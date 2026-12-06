from __future__ import annotations

import json
import hashlib
import math
import re
import unicodedata
from pathlib import Path
from typing import Any


SCHEMA_VERSION = 1
EVIDENCE_KINDS = {"spontaneous_active", "cued_active", "receptive", "exposure"}
OUTCOMES = {"correct", "incorrect", "uncertain", "viewed"}
STATUSES = {"unassessed", "exposed", "partial", "mastered", "needs_practice"}
_LANGUAGE_ID = re.compile(r"^(?:[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*|x(?:-[A-Za-z0-9]{1,8})+)$")
_SHA256 = re.compile(r"^[0-9a-f]{64}$")


class ContractError(ValueError):
    """Raised when a language pack violates the public contract."""


def validate_pack(path: str | Path) -> dict[str, Any]:
    root = Path(path)
    manifest = _read_json(root / "manifest.json")
    if manifest.get("schema_version") != SCHEMA_VERSION:
        raise ContractError("unsupported schema_version")
    entries = _read_json(root / "entries.json")
    clusters = _read_json(root / "clusters.json")
    neighbors = _read_json(root / "neighbors.json")
    sources = _read_json(root / "sources.json")

    if not _LANGUAGE_ID.fullmatch(str(manifest.get("language_id", ""))):
        raise ContractError("language_id must be a BCP-47 language tag")
    if not isinstance(entries, list) or not entries:
        raise ContractError("entries must be a non-empty array")
    if manifest.get("entry_count") != len(entries):
        raise ContractError("entry_count does not match entries")
    if not isinstance(manifest.get("assessment_prompt_templates"), list) or not manifest["assessment_prompt_templates"]:
        raise ContractError("assessment_prompt_templates must be a non-empty array")
    variants = manifest.get("pronunciation_variants")
    if not isinstance(variants, list) or not all(isinstance(item, dict) and isinstance(item.get("id"), str) and item["id"] for item in variants):
        raise ContractError("pronunciation_variants must contain IDs")
    variant_ids = {item["id"] for item in variants}
    if len(variant_ids) != len(variants):
        raise ContractError("pronunciation variant IDs must be unique")
    if not isinstance(sources, list) or not sources or not all(isinstance(source, dict) and isinstance(source.get("id"), str) and source["id"] for source in sources):
        raise ContractError("sources must contain records with unique IDs")
    source_ids = {source["id"] for source in sources}
    if len(source_ids) != len(sources):
        raise ContractError("source IDs must be unique")

    entry_ids: set[str] = set()
    cluster_ids = {item.get("id") for item in clusters if isinstance(item, dict)} if isinstance(clusters, list) else set()
    for entry in entries:
        if not isinstance(entry, dict):
            raise ContractError("each entry must be an object")
        entry_id = entry.get("id")
        lemma = entry.get("lemma")
        if not isinstance(entry_id, str) or not entry_id or entry_id in entry_ids:
            raise ContractError("entry IDs must be non-empty and unique")
        entry_ids.add(entry_id)
        if not isinstance(lemma, str) or not lemma or unicodedata.normalize("NFC", lemma) != lemma:
            raise ContractError(f"{entry_id}: lemma must be non-empty NFC text")
        if entry.get("cluster_id") not in cluster_ids:
            raise ContractError(f"{entry_id}: unknown cluster_id")
        if not isinstance(entry.get("forms"), list) or not isinstance(entry.get("senses"), list):
            raise ContractError(f"{entry_id}: forms and senses must be arrays")
        rank = entry.get("frequency_rank")
        if rank is not None and (not isinstance(rank, int) or rank < 0):
            raise ContractError(f"{entry_id}: frequency_rank must be a non-negative integer or null")
        score = entry.get("frequency_zipf")
        if score is not None and (isinstance(score, bool) or not isinstance(score, (int, float)) or not math.isfinite(score) or score < 0):
            raise ContractError(f"{entry_id}: frequency_zipf must be a non-negative finite number or null")
        level = entry.get("cefr_level")
        if level is not None and (not isinstance(level, str) or level not in {"A1", "A2", "B1", "B2", "C1", "C2"}
                      or not isinstance(entry.get("cefr_source"), str) or entry["cefr_source"] not in source_ids):
            raise ContractError(f"{entry_id}: CEFR level requires a valid level and source")
        cefr_basis = entry.get("cefr_basis")
        if cefr_basis is not None and cefr_basis not in {"source", "inherited", "estimated"}:
            raise ContractError(f"{entry_id}: invalid cefr_basis")
        if not all(isinstance(form, str) and form and unicodedata.normalize("NFC", form) == form for form in entry["forms"]):
            raise ContractError(f"{entry_id}: forms must be non-empty strings")
        sense_ids: set[str] = set()
        for sense in entry["senses"]:
            if not isinstance(sense, dict) or not isinstance(sense.get("id"), str) or not sense["id"] or sense["id"] in sense_ids:
                raise ContractError(f"{entry_id}: sense IDs must be non-empty and unique")
            sense_ids.add(sense["id"])
            if sense.get("source_id") not in source_ids:
                raise ContractError(f"{entry_id}/{sense['id']}: unknown source_id")
            if not isinstance(sense.get("definition"), str) or not isinstance(sense.get("examples"), list):
                raise ContractError(f"{entry_id}/{sense['id']}: definition and examples must be present")
            translations = sense.get("translations", {})
            translation_sources = sense.get("translation_sources", {})
            if not isinstance(translations, dict) or not isinstance(translation_sources, dict):
                raise ContractError(f"{entry_id}/{sense['id']}: translations must be language-keyed objects")
            for language, words in translations.items():
                if (not isinstance(language, str) or not _LANGUAGE_ID.fullmatch(language) or not isinstance(words, list)
                        or not words or not all(isinstance(word, str) and word.strip() for word in words)
                        or not isinstance(translation_sources.get(language), str) or translation_sources[language] not in source_ids):
                    raise ContractError(f"{entry_id}/{sense['id']}: translations require valid language, words and source")
        pronunciations = entry.get("pronunciations")
        if not isinstance(pronunciations, list):
            raise ContractError(f"{entry_id}: pronunciations must be an array")
        for pronunciation in pronunciations:
            if not isinstance(pronunciation, dict) or pronunciation.get("variant_id") not in variant_ids:
                raise ContractError(f"{entry_id}: pronunciation references an unknown variant")
            if pronunciation.get("ipa") is not None and not isinstance(pronunciation["ipa"], str):
                raise ContractError(f"{entry_id}: IPA must be a string or null")
            if pronunciation.get("audio_url") is not None and not isinstance(pronunciation["audio_url"], str):
                raise ContractError(f"{entry_id}: audio_url must be a string or null")
        if not isinstance(entry.get("x"), (int, float)) or not isinstance(entry.get("y"), (int, float)):
            raise ContractError(f"{entry_id}: coordinates must be numbers")
        if not math.isfinite(entry["x"]) or not math.isfinite(entry["y"]):
            raise ContractError(f"{entry_id}: coordinates must be finite")
        if not 0 <= entry["x"] <= 1 or not 0 <= entry["y"] <= 1:
            raise ContractError(f"{entry_id}: coordinates must be normalized")

    entries_by_id = {entry["id"]: entry for entry in entries}
    for entry in entries:
        canonical_id = entry.get("canonical_id")
        if canonical_id is not None and (not isinstance(canonical_id, str) or canonical_id == entry["id"]
                                         or canonical_id not in entries_by_id or entries_by_id[canonical_id].get("canonical_id") is not None):
            raise ContractError(f"{entry['id']}: canonical_id must reference a base entry")

    if not isinstance(clusters, list) or not clusters:
        raise ContractError("clusters must be a non-empty array")
    seen_clusters: set[str] = set()
    for cluster in clusters:
        if not isinstance(cluster, dict) or not isinstance(cluster.get("representative_entry_ids"), list):
            raise ContractError("clusters must contain representative entry IDs")
        cluster_id = cluster.get("id")
        if not isinstance(cluster_id, str) or not cluster_id or cluster_id in seen_clusters:
            raise ContractError("cluster IDs must be non-empty and unique")
        seen_clusters.add(cluster_id)
        if not set(cluster["representative_entry_ids"]).issubset(entry_ids):
            raise ContractError(f"{cluster.get('id')}: unknown representative entry")
        if not all(isinstance(cluster.get(axis), (int, float)) and math.isfinite(cluster[axis]) and 0 <= cluster[axis] <= 1 for axis in ("x", "y")):
            raise ContractError(f"{cluster_id}: coordinates must be finite and normalized")

    if not isinstance(neighbors, dict):
        raise ContractError("neighbors must be an object keyed by entry ID")
    if set(neighbors) != entry_ids:
        raise ContractError("neighbors must contain a record for every entry")
    for entry_id, neighbor_ids in neighbors.items():
        if entry_id not in entry_ids or not isinstance(neighbor_ids, list):
            raise ContractError(f"invalid neighbors record for {entry_id}")
        if len(neighbor_ids) > 20 or len(set(neighbor_ids)) != len(neighbor_ids) or entry_id in neighbor_ids or not set(neighbor_ids).issubset(entry_ids):
            raise ContractError(f"{entry_id}: neighbors must reference at most 20 known entries")

    assets = manifest.get("assets")
    if not isinstance(assets, dict) or not assets:
        raise ContractError("manifest assets must be a non-empty object")
    for name, asset in assets.items():
        if not isinstance(asset, dict) or not isinstance(asset.get("path"), str):
            raise ContractError(f"invalid asset record: {name}")
        if not _SHA256.fullmatch(str(asset.get("sha256", ""))):
            raise ContractError(f"invalid SHA256 for asset: {name}")
        relative_path = Path(asset["path"])
        if relative_path.is_absolute() or ".." in relative_path.parts:
            raise ContractError(f"unsafe asset path: {asset['path']}")
        asset_path = root / relative_path
        if not asset_path.is_file():
            raise ContractError(f"missing asset: {asset['path']}")
        if hashlib.sha256(asset_path.read_bytes()).hexdigest() != asset["sha256"]:
            raise ContractError(f"checksum mismatch for asset: {asset['path']}")
    return {"manifest": manifest, "entries": entries, "clusters": clusters, "neighbors": neighbors, "sources": sources}


def _read_json(path: Path) -> Any:
    try:
        with path.open(encoding="utf-8") as file:
            return json.load(file)
    except (OSError, json.JSONDecodeError) as error:
        raise ContractError(f"cannot read {path.name}: {error}") from error
