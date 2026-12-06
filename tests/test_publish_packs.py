import hashlib
import importlib.util
import json
from argparse import Namespace
from pathlib import Path

import pytest

from vocab_atlas.build import build_pack, fixture_entries, worker_assets
from vocab_atlas.contracts import ContractError
from vocab_atlas.languages.en import EnglishAdapter
from vocab_atlas.publish_packs import REQUIRED_SOURCES, checked_files, stage_packs


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")


def mock_reviewed_pack(root, lang):
    # Entirely invented test data shaped like a production manifest. No source downloads.
    adapter = EnglishAdapter()
    source_ids = sorted(REQUIRED_SOURCES[lang])
    adapter.pack_config = {**adapter.pack_config, "sources": [{"id": name} for name in source_ids]}
    raw = fixture_entries(3)
    for entry in raw:
        entry["cefr_level"] = "A1"
        entry["cefr_source"] = source_ids[0]
        entry["senses"][0]["source_id"] = source_ids[0]
    result = build_pack(raw, root / lang, lang, adapter, fixture=True)
    manifest = result["manifest"]
    manifest.update(pack_version="0.3.7", embedding_model="mock-model")
    write_json(root / lang / "manifest.json", manifest)
    return root / lang


def test_publish_both_preserves_preview_and_ui(tmp_path):
    source, dest = tmp_path / "source", tmp_path / "site" / "packs"
    for lang in ("en", "ru"):
        mock_reviewed_pack(source, lang)
    dest.mkdir(parents=True)
    (dest / "qaa").mkdir()
    (dest / "qaa" / "sentinel").write_text("unchanged")
    write_json(dest / "index.json", {"schema_version": 1, "packs": [{"language_id": "qaa", "manifest": "qaa/manifest.json"}]})
    (dest.parent / "index.html").write_text("UI")
    attribution = tmp_path / "ATTRIBUTION.md"
    attribution.write_text("Test notices")
    stage_packs(source, dest, ["en", "ru"], attribution)
    assert [item["language_id"] for item in json.loads((dest / "index.json").read_text())["packs"]] == ["en", "ru", "qaa"]
    for lang in ("en", "ru"):
        assert checked_files(dest / lang, lang) == checked_files(source / lang, lang)
        assert all(p.read_bytes() == (dest / lang / p.name).read_bytes() for p in (source / lang).iterdir())
    assert (dest / "qaa" / "sentinel").read_text() == "unchanged"
    assert (dest.parent / "index.html").read_text() == "UI"
    assert (dest / "ATTRIBUTION.md").read_text() == "Test notices"


def test_single_language_replaces_stale_files_without_touching_other_language(tmp_path):
    source, dest = tmp_path / "source", tmp_path / "dest"
    mock_reviewed_pack(source, "en")
    mock_reviewed_pack(source, "ru")
    attr = tmp_path / "notice"
    attr.write_text("notice")
    stage_packs(source, dest, ["en", "ru"], attr)
    before = {p.name: p.read_bytes() for p in (dest / "ru").iterdir()}
    (dest / "en" / "stale.json").write_text("old")
    stage_packs(source, dest, ["en"], attr)
    assert not (dest / "en" / "stale.json").exists()
    assert before == {p.name: p.read_bytes() for p in (dest / "ru").iterdir()}
    assert [p["language_id"] for p in json.loads((dest / "index.json").read_text())["packs"]] == ["en", "ru"]


@pytest.mark.parametrize("failure", ["fixture", "extra", "missing", "tampered", "inconsistent", "kelly", "path"])
def test_rejects_bad_pack_before_mutating_destination(tmp_path, failure):
    source, dest = tmp_path / "source", tmp_path / "dest"
    mock_reviewed_pack(source, "en")
    root = mock_reviewed_pack(source, "ru")
    manifest = json.loads((root / "manifest.json").read_text())
    if failure == "fixture":
        manifest["pack_version"] = "0.1.0-synthetic"
    elif failure == "extra":
        (root / ".env").write_text("not public")
    elif failure == "missing":
        (root / "neighbors_00.json").unlink()
    elif failure == "tampered":
        (root / "entries_worker.json").write_text("[]")
    elif failure == "inconsistent":
        path = root / "entries_worker.json"
        write_json(path, [])
        manifest["assets"]["entries_worker"]["sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
    elif failure == "kelly":
        path = root / "sources.json"
        records = json.loads(path.read_text())
        records.append({"id": "kelly-2013"})
        write_json(path, records)
        manifest["assets"]["sources"]["sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
    elif failure == "path":
        manifest["assets"]["entries"]["path"] = "../entries.json"
    write_json(root / "manifest.json", manifest)
    dest.mkdir()
    attr = tmp_path / "notice"
    attr.write_text("notice")
    with pytest.raises((ValueError, ContractError)):
        stage_packs(source, dest, ["en", "ru"], attr)
    assert not list(dest.iterdir())


@pytest.mark.parametrize("lang", ["en", "ru", "both"])
def test_data_only_setup_never_runs_npm_or_other_language(tmp_path, monkeypatch, lang):
    spec = importlib.util.spec_from_file_location("atlas_setup", Path(__file__).parents[1] / "scripts" / "setup.py")
    setup = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(setup)
    monkeypatch.setattr(setup, "ROOT", tmp_path)
    monkeypatch.setattr(setup, "CACHE", tmp_path / ".cache")
    monkeypatch.setattr(setup, "install_python_dependencies", lambda _: None)
    monkeypatch.setattr(setup, "extract_wordnet", lambda *_: tmp_path / "wordnet")
    monkeypatch.setattr(setup, "copy_pack", lambda *_: None)
    monkeypatch.setattr(setup, "english_pack_needs_build", lambda *_: True)
    monkeypatch.setattr(setup, "russian_pack_needs_build", lambda *_: True)
    downloads, commands = [], []
    monkeypatch.setattr(setup, "download", lambda url, *_: downloads.append(url))
    monkeypatch.setattr(setup, "run", lambda command, **_: commands.append(command))
    setup.setup(Namespace(packs_only=True, language=lang, rebuild=True, include_kelly=False, english_limit=10000, russian_limit=10000), Path("python"))
    assert not any("npm" in command[0] for command in commands)
    assert not any("pytest" in command for command in commands)
    assert any("WordNet" in url for url in downloads) == (lang in ("en", "both"))
    assert any("russian-dictionary" in url for url in downloads) == (lang in ("ru", "both"))
    builds = [command[command.index("--lang") + 1] for command in commands if "build" in command]
    assert set(builds) == ({"en", "ru"} if lang == "both" else {lang})
