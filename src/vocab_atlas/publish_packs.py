"""Validate and stage only public language-pack files. No downloads or Git access."""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

from .build import worker_assets
from .contracts import validate_pack

LANGUAGES = {"en": "English", "ru": "Russian"}
REQUIRED_SOURCES = {
    "en": {"wordnet-3.0", "wordfreq-3.1.1", "cefr-j-v1.6", "multilingual-e5-small"},
    "ru": {"openrussian-api", "openrussian-forms-backup", "multilingual-e5-small"},
}
ASSET_NAMES = {"entries", "clusters", "neighbors", "sources", "entries_worker"} | {
    f"neighbors_{i:02x}" for i in range(16)
}
MAX_FILE_BYTES = 95 * 1024 * 1024


def checked_files(root: Path, language: str) -> list[str]:
    """Fail closed on unknown files, fixtures, incomplete packs and mismatched shards."""
    if language not in LANGUAGES or root.is_symlink() or not root.is_dir():
        raise ValueError(f"Invalid pack directory: {language}")
    expected = {"manifest.json"} | {f"{name}.json" for name in ASSET_NAMES}
    if {p.name for p in root.iterdir()} != expected:
        raise ValueError(f"{language}: unexpected or missing pack files")
    for filename in expected:
        path = root / filename
        if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_FILE_BYTES:
            raise ValueError(f"{language}: invalid or oversized asset {filename}")
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    if (manifest.get("language_id") != language
            or "synthetic" in str(manifest.get("pack_version", "")).lower()
            or "synthetic" in str(manifest.get("embedding_model", "")).lower()):
        raise ValueError(f"{language}: synthetic or mismatched pack")
    assets = manifest.get("assets", {})
    if set(assets) != ASSET_NAMES or any(
        not isinstance(asset, dict) or asset.get("path") != f"{name}.json"
        for name, asset in assets.items()
    ):
        raise ValueError(f"{language}: invalid manifest asset allowlist")
    pack = validate_pack(root)
    if {source["id"] for source in pack["sources"]} != REQUIRED_SOURCES[language]:
        raise ValueError(f"{language}: unexpected sources (Kelly/noncommercial sources are not published)")
    if any(not entry["id"].startswith(f"{language}:") for entry in pack["entries"]):
        raise ValueError(f"{language}: invalid entry ID prefix")
    if not any(entry.get("cefr_level") and not entry.get("canonical_id") for entry in pack["entries"]):
        raise ValueError(f"{language}: no classified headwords")
    for filename, records in worker_assets(pack["entries"], pack["neighbors"]).items():
        if json.loads((root / filename).read_text(encoding="utf-8")) != records:
            raise ValueError(f"{language}: inconsistent Worker asset {filename}")
    return sorted(expected)


def stage_packs(source: Path, destination: Path, languages: list[str], attribution: Path) -> None:
    """Check all requested packs first, then replace only those packs and their index records."""
    if not languages or len(set(languages)) != len(languages):
        raise ValueError("Select distinct languages")
    checked = {lang: checked_files(source / lang, lang) for lang in languages}
    index_path = destination / "index.json"
    index = json.loads(index_path.read_text(encoding="utf-8")) if index_path.exists() else {"schema_version": 1, "packs": []}
    if index.get("schema_version") != 1 or not isinstance(index.get("packs"), list):
        raise ValueError("Invalid public discovery index")
    existing = index["packs"]
    ids = [item["language_id"] for item in existing]
    if len(set(ids)) != len(ids):
        raise ValueError("Duplicate public language index entries")
    if not attribution.is_file() or attribution.is_symlink():
        raise ValueError("Missing attribution")
    for lang in languages:
        target = destination / lang
        if target.is_symlink() or (target.exists() and not target.is_dir()):
            raise ValueError(f"Invalid public target: {lang}")
    destination.mkdir(parents=True, exist_ok=True)
    for lang, filenames in checked.items():
        target = destination / lang
        if target.exists():
            shutil.rmtree(target)
        target.mkdir()
        for filename in filenames:
            shutil.copyfile(source / lang / filename, target / filename)
    by_language = {item["language_id"]: item for item in existing}
    for lang in languages:
        by_language[lang] = {"language_id": lang, "display_name": LANGUAGES[lang], "manifest": f"{lang}/manifest.json"}
    index["packs"] = [by_language[lang] for lang in LANGUAGES if lang in by_language] + [
        item for lang, item in by_language.items() if lang not in LANGUAGES
    ]
    shutil.copyfile(attribution, destination / "ATTRIBUTION.md")
    index_path.write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--destination", type=Path, required=True)
    parser.add_argument("--language", choices=("both", *LANGUAGES), required=True)
    parser.add_argument("--attribution", type=Path, required=True)
    args = parser.parse_args()
    stage_packs(args.source, args.destination, list(LANGUAGES) if args.language == "both" else [args.language], args.attribution)


if __name__ == "__main__":
    main()
