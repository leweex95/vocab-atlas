import json
import sys
import unicodedata
from types import SimpleNamespace
from pathlib import Path
import pytest

from vocab_atlas.build import build_pack, fixture_entries, worker_assets
from vocab_atlas.contracts import validate_pack
from vocab_atlas.languages.en import EnglishAdapter, add_attested_forms, add_wordfreq_scores, annotate_inflected_entries, consolidate_inflected_entries, load_wordnet_derivations, load_wordnet_entries, merge_entries, normalize_wordnet_markers


def test_fixture_build_is_complete_and_ids_are_stable(tmp_path: Path) -> None:
    source = fixture_entries(100)
    first = build_pack(source, tmp_path / "first", "en", EnglishAdapter(), fixture=True)
    second = build_pack(source, tmp_path / "second", "en", EnglishAdapter(), fixture=True)
    first_ids = [entry["id"] for entry in first["entries"]]
    assert first_ids == [entry["id"] for entry in second["entries"]]
    assert first["manifest"]["entry_count"] == 100
    assert first["manifest"]["embedding_model"] == "synthetic-hash-vectors-not-semantic"
    assert len(first["neighbors"]) == 100
    assert all(len(entry_ids) <= 20 for entry_ids in first["neighbors"].values())
    assert validate_pack(tmp_path / "first")["entries"]


def test_unicode_is_normalized_and_kept(tmp_path: Path) -> None:
    entry = fixture_entries(1)[0]
    entry.update({"lemma": "cafe\u0301", "source_key": "fixture:unicode", "forms": ["cafe\u0301s"]})
    built = build_pack([entry], tmp_path / "unicode", "en", EnglishAdapter(), fixture=True)
    saved = json.loads((tmp_path / "unicode" / "entries.json").read_text(encoding="utf-8"))[0]
    assert saved["lemma"] == unicodedata.normalize("NFC", "cafe\u0301")
    assert saved["forms"] == [unicodedata.normalize("NFC", "cafe\u0301s")]
    assert built["manifest"]["entry_count"] == 1


def test_english_frequency_and_dictionary_sources_merge_without_inventing_fields() -> None:
    merged = merge_entries(
        [{"lemma": "cafe\u0301", "frequency_rank": 42, "forms": ["cafes"]}],
        [{"lemma": "café", "forms": ["café's"], "senses": [{"id": "s1", "definition": "a coffeehouse", "examples": [], "source_id": "dict"}], "pronunciations": []}],
    )
    assert len(merged) == 1
    assert merged[0]["lemma"] == "café"
    assert merged[0]["frequency_rank"] == 42
    assert merged[0]["forms"] == ["cafes", "café's"]
    assert merged[0]["pronunciations"] == []


def test_wordnet_parser_uses_frequency_order_real_glosses_and_exception_forms(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    (tmp_path / "data.noun").write_text(
        '00000001 00 n 02 orchard 0 orchard_house 0 00 | a cultivated area; "we visited the orchard"\n',
        encoding="utf-8",
    )
    for pos in ("verb", "adj", "adv"):
        (tmp_path / f"data.{pos}").write_text("", encoding="utf-8")
    (tmp_path / "noun.exc").write_text("orchards orchard\n", encoding="utf-8")
    (tmp_path / "verb.exc").write_text("", encoding="utf-8")
    (tmp_path / "adj.exc").write_text("", encoding="utf-8")
    (tmp_path / "adv.exc").write_text("", encoding="utf-8")
    monkeypatch.setitem(sys.modules, "sklearn", SimpleNamespace())
    monkeypatch.setitem(sys.modules, "sklearn.feature_extraction", SimpleNamespace())
    monkeypatch.setitem(sys.modules, "sklearn.feature_extraction.text", SimpleNamespace(ENGLISH_STOP_WORDS=frozenset()))
    monkeypatch.setitem(sys.modules, "wordfreq", SimpleNamespace(top_n_list=lambda _language, _count: ["orchard", "orchard house"]))

    entries = load_wordnet_entries(tmp_path, 2)

    assert [entry["lemma"] for entry in entries] == ["orchard", "orchard house"]
    assert entries[0]["frequency_rank"] == 1
    assert entries[0]["forms"] == ["orchards"]
    assert entries[0]["senses"][0]["definition"] == "a cultivated area"
    assert entries[0]["senses"][0]["examples"] == ["we visited the orchard"]


def test_wordnet_full_inventory_includes_unranked_words_but_not_phrases(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    (tmp_path / "data.noun").write_text(
        '00000001 00 n 03 Orchard 0 orchard_house 0 rareword 0 00 | a definition\n', encoding="utf-8"
    )
    for pos in ("verb", "adj", "adv"):
        (tmp_path / f"data.{pos}").write_text("", encoding="utf-8")
    monkeypatch.setitem(sys.modules, "sklearn", SimpleNamespace())
    monkeypatch.setitem(sys.modules, "sklearn.feature_extraction", SimpleNamespace())
    monkeypatch.setitem(sys.modules, "sklearn.feature_extraction.text", SimpleNamespace(ENGLISH_STOP_WORDS=frozenset()))
    monkeypatch.setitem(sys.modules, "wordfreq", SimpleNamespace(top_n_list=lambda _language, _count: ["orchard"]))

    entries = load_wordnet_entries(tmp_path, None)

    assert [entry["lemma"] for entry in entries] == ["orchard", "rareword"]
    assert entries[1]["frequency_rank"] is None


def test_consolidation_merges_shared_inflections_without_dropping_distinct_words() -> None:
    entries = [
        {"lemma": "run", "frequency_rank": 1, "forms": ["running"], "senses": [{"id": "shared"}]},
        {"lemma": "running", "frequency_rank": 2, "forms": [], "senses": [{"id": "shared"}, {"id": "extra"}]},
        {"lemma": "see", "frequency_rank": 3, "forms": ["saw"], "senses": [{"id": "sight"}]},
        {"lemma": "saw", "frequency_rank": 4, "forms": [], "senses": [{"id": "tool"}]},
    ]
    result, aliases = consolidate_inflected_entries(entries)
    assert [entry["lemma"] for entry in result] == ["run", "see", "saw"]
    assert aliases == {"running": "run"}
    assert {sense["id"] for sense in result[0]["senses"]} == {"shared", "extra"}
    assert "running" in result[0]["forms"]
    annotated, id_aliases = annotate_inflected_entries([{**entry, "id": entry["lemma"]} for entry in entries])
    assert id_aliases == {"running": "run"}
    assert next(entry for entry in annotated if entry["lemma"] == "running")["canonical_id"] == "run"
    assert {sense["id"] for sense in annotated[0]["senses"]} == {"shared", "extra"}


def test_common_inflections_are_attested_and_do_not_override_independent_words() -> None:
    entries = [
        {"lemma": "school", "forms": [], "senses": [{"id": "school", "pos": "noun"}]},
        {"lemma": "saw", "forms": [], "senses": [{"id": "tool", "pos": "noun"}]},
        {"lemma": "saws", "forms": [], "senses": [{"id": "different", "pos": "noun"}]},
        {"lemma": "run", "forms": ["ran", "running"], "senses": [{"id": "run", "pos": "verb"}]},
    ]
    add_attested_forms(entries, ["schools", "saws", "schoolzz", "runed", "runing", "runes", "runs"])
    assert entries[0]["forms"] == ["schools"]
    assert "saws" not in entries[1]["forms"]
    assert entries[3]["forms"] == ["ran", "running", "runs"]


def test_derivational_links_distinguish_gerunds_from_independent_words(tmp_path: Path) -> None:
    (tmp_path / "data.noun").write_text(
        "00000001 00 n 02 talk 0 talking 0 001 + 00000002 v 0101 | conversation\n"
        "00000003 00 n 02 even 0 evening 0 000 | time of day\n", encoding="utf-8"
    )
    derivations = load_wordnet_derivations(tmp_path)
    assert derivations == {"n00000001": {"v00000002"}}
    entries = [
        {"lemma": "talk", "id": "talk", "forms": ["talking"], "senses": [{"id": "n00000001"}, {"id": "v00000002"}]},
        {"lemma": "talking", "id": "talking", "forms": [], "senses": [{"id": "n00000001"}]},
        {"lemma": "even", "id": "even", "forms": ["evening"], "senses": [{"id": "n00000003"}, {"id": "v00000004"}]},
        {"lemma": "evening", "id": "evening", "forms": [], "senses": [{"id": "n00000003"}]},
    ]
    _, aliases = annotate_inflected_entries(entries, {}, derivations)
    assert aliases == {"talking": "talk"}


def test_wordnet_syntax_markers_are_removed_without_losing_ids_or_senses() -> None:
    entries = [
        {"id": "run", "lemma": "run", "forms": [], "senses": [{"id": "verb"}]},
        {"id": "running", "lemma": "running", "canonical_id": "run", "forms": [], "senses": []},
        {"id": "running-tag", "lemma": "running(a)", "forms": [], "senses": [{"id": "adjective"}]},
        {"id": "ablaze", "lemma": "ablaze(p)", "forms": [], "senses": [{"id": "ablaze"}]},
        {"id": "ablaze-other", "lemma": "ablaze(a)", "forms": [], "senses": [{"id": "other"}]},
    ]
    result, aliases = normalize_wordnet_markers(entries)
    by_id = {entry["id"]: entry for entry in result}
    assert aliases == {"running-tag": "run", "ablaze-other": "ablaze"}
    assert by_id["ablaze"]["lemma"] == "ablaze"
    assert {sense["id"] for sense in by_id["run"]["senses"]} == {"verb", "adjective"}
    assert {sense["id"] for sense in by_id["ablaze"]["senses"]} == {"ablaze", "other"}


def test_wordfreq_scores_leave_missing_corpus_values_unknown(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(sys.modules, "wordfreq", SimpleNamespace(zipf_frequency=lambda word, language: 5.2 if word == "school" else 0.0))
    entries = [{"lemma": "school"}, {"lemma": "unobserved"}]
    add_wordfreq_scores(entries)
    assert entries[0]["frequency_zipf"] == 5.2
    assert entries[1]["frequency_zipf"] is None


def test_worker_assets_keep_assessment_data_and_partition_neighbors() -> None:
    entry = {**fixture_entries(1)[0], "id": "en:one", "cluster_id": "c00", "x": 0.1, "y": 0.2}
    assets = worker_assets([entry], {"en:one": []})
    assert assets["entries_worker.json"][0][5][0][2] == entry["senses"][0]["definition"]
    assert assets[f"neighbors_{sum(b'en:one') % 16:02x}.json"] == {"en:one": {"entry": entry, "neighbors": []}}


def test_cefr_and_translation_data_require_attributed_sources(tmp_path: Path) -> None:
    entry = fixture_entries(1)[0]
    entry.update({"cefr_level": "B2", "cefr_source": "synthetic"})
    entry["senses"][0].update({"translations": {"hu": ["teszt"]}, "translation_sources": {"hu": "synthetic"}})
    assert build_pack([entry], tmp_path / "valid", "en", EnglishAdapter(), fixture=True)["entries"][0]["cefr_level"] == "B2"
    entry["senses"][0]["translation_sources"] = {"hu": "missing"}
    with pytest.raises(ValueError, match="translations require"):
        build_pack([entry], tmp_path / "invalid", "en", EnglishAdapter(), fixture=True)