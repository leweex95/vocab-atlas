from __future__ import annotations

import hashlib
import json
import math
import random
import unicodedata
from pathlib import Path
from typing import Any

from .contracts import validate_pack


def build_pack(
    raw_entries: list[dict[str, Any]],
    output: str | Path,
    language_id: str,
    adapter: Any,
    *,
    fixture: bool = False,
    model_name: str = "intfloat/multilingual-e5-small",
    model_revision: str | None = None,
    seed: int = 17,
    cluster_count: int = 40,
) -> dict[str, Any]:
    if not raw_entries:
        raise ValueError("at least one source entry is required")
    entries = [adapter.normalize_entry(raw) for raw in raw_entries]
    ids: set[str] = set()
    for entry in entries:
        source_key = unicodedata.normalize("NFC", str(entry.get("source_key", entry["lemma"])))
        if not source_key:
            raise ValueError("source_key must not be empty")
        entry_id = f"{language_id}:{hashlib.sha256(source_key.encode('utf-8')).hexdigest()[:16]}"
        if entry_id in ids:
            raise ValueError(f"duplicate source key: {source_key}")
        ids.add(entry_id)
        entry["id"] = entry_id

    annotate = getattr(adapter, "annotate_entry_ids", None)
    if annotate and not fixture:
        entries = annotate(entries)
    texts = [adapter.embedding_text(entry) for entry in entries]
    if fixture:
        vectors = _fixture_vectors(texts, seed)
        coordinates, labels = _fixture_layout(vectors, cluster_count)
        used_model = "synthetic-hash-vectors-not-semantic"
    else:
        vectors, coordinates, labels = _model_geometry(texts, model_name, model_revision, seed, cluster_count)
        used_model = f"{model_name}@{model_revision}" if model_revision else model_name

    clusters: dict[int, list[str]] = {}
    for index, entry in enumerate(entries):
        entry["cluster_id"] = f"c{labels[index]:02d}"
        entry["x"], entry["y"] = coordinates[index]
        clusters.setdefault(labels[index], []).append(entry["id"])

    for entry in entries:
        entry.setdefault("frequency_rank", None)
        entry.setdefault("pronunciations", [])

    cluster_records = []
    position_by_id = {entry["id"]: index for index, entry in enumerate(entries)}
    by_id = {entry["id"]: entry for entry in entries}
    for label, member_ids in sorted(clusters.items()):
        center = [sum(vectors[position_by_id[item]][axis] for item in member_ids) / len(member_ids) for axis in range(len(vectors[0]))]
        representatives = sorted(member_ids, key=lambda entry_id: sum(
            (value - center[axis]) ** 2 for axis, value in enumerate(vectors[position_by_id[entry_id]])
        ))
        content_words = [by_id[entry_id] for entry_id in representatives if any(sense["pos"] in {"noun", "verb", "adjective", "adverb"} for sense in by_id[entry_id]["senses"]) and len(by_id[entry_id]["lemma"]) > 2]
        label_words = []
        for candidate in sorted(content_words, key=lambda entry: (entry["frequency_rank"] is None, entry["frequency_rank"] or 0)):
            if candidate["lemma"].casefold() not in {word.casefold() for word in label_words}:
                label_words.append(candidate["lemma"])
            if len(label_words) == 3:
                break
        representative_ids = [entry["id"] for entry in content_words[:3]] or representatives[:3]
        representative_entry = by_id[representatives[0]]
        cluster_records.append({
            "id": f"c{label:02d}",
            "label": ", ".join(label_words) if label_words else f"Cluster {label + 1}",
            "representative_entry_ids": representative_ids,
            "x": representative_entry["x"],
            "y": representative_entry["y"],
        })

    neighbors = _top_neighbors(vectors, [entry["id"] for entry in entries], fixture)
    config = getattr(adapter, "pack_config", {})
    sources = config.get("sources", [{"id": "synthetic", "name": "Synthetic fixture", "version": "1", "license": "CC0-1.0", "url": None, "transformations": "Synthetic test data."}])
    source_ids = {source["id"] for source in sources}
    for entry in entries:
        for sense in entry.get("senses", []):
            if sense.get("source_id") not in source_ids:
                raise ValueError(f"{entry['id']}: sense references unknown source_id")
        entry.pop("source_key", None)

    target = Path(output)
    target.mkdir(parents=True, exist_ok=True)
    records = {
        "entries.json": entries,
        "clusters.json": cluster_records,
        "neighbors.json": neighbors,
        "sources.json": sources,
    }
    if not fixture:
        records.update(worker_assets(entries, neighbors))
    for filename, value in records.items():
        (target / filename).write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    assets = {
        filename.removesuffix(".json"): {
            "path": filename,
            "sha256": hashlib.sha256((target / filename).read_bytes()).hexdigest(),
        }
        for filename in records
    }
    manifest = {
        "schema_version": 1,
        "pack_version": "0.1.0-synthetic" if fixture else config.get("pack_version", "0.2.0"),
        "language_id": language_id,
        "display_name": config.get("display_name", language_id),
        "direction": config.get("direction", "ltr"),
        "default_locale": config.get("default_locale", language_id),
        "pronunciation_variants": adapter.pronunciation_variants(config),
        "entry_count": len(entries),
        "assets": assets,
        "embedding_model": used_model,
        "build_seed": seed,
        "assessment_prompt_version": "1",
        "assessment_prompt_templates": config.get("assessment_prompt_templates", []),
    }
    if config.get("frequency_scale"):
        manifest["frequency_scale"] = config["frequency_scale"]
    elif any(entry.get("frequency_zipf") is not None for entry in entries):
        manifest["frequency_scale"] = "wordfreq-zipf"
    if config.get("assessment_topic_templates"):
        manifest["assessment_topic_templates"] = config["assessment_topic_templates"]
    (target / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return validate_pack(target)


def fixture_entries(count: int = 100) -> list[dict[str, Any]]:
    return [
        {
            "source_key": f"fixture:{index:05d}",
            "lemma": f"fixture token {index:05d}",
            "frequency_rank": index + 1,
            "forms": [f"fixture token {index:05d}s"],
            "senses": [{
                "id": "s1",
                "pos": "noun",
                "definition": f"synthetic definition {index:05d}",
                "examples": [],
                "source_id": "synthetic",
            }],
            "pronunciations": [],
        }
        for index in range(count)
    ]


def worker_assets(entries: list[dict[str, Any]], neighbors: dict[str, list[str]]) -> dict[str, Any]:
    compact = []
    shards: list[dict[str, dict[str, Any]]] = [{} for _ in range(16)]
    for entry in entries:
        senses = [[sense["id"], sense["pos"], sense["definition"][:600]] for sense in entry["senses"]]
        compact.append([entry["id"], entry["lemma"], entry["cluster_id"], entry["forms"], entry["frequency_rank"], senses, entry.get("canonical_id")])
        shard = sum(entry["id"].encode("utf-8")) % len(shards)
        shards[shard][entry["id"]] = {"entry": entry, "neighbors": neighbors[entry["id"]]}
    return {"entries_worker.json": compact, **{f"neighbors_{index:02x}.json": value for index, value in enumerate(shards)}}


def _fixture_vectors(texts: list[str], seed: int) -> list[list[float]]:
    vectors = []
    for text in texts:
        digest = hashlib.sha256(f"{seed}:{text}".encode("utf-8")).digest()
        generator = random.Random(int.from_bytes(digest[:8], "big"))
        vector = [generator.uniform(-1, 1) for _ in range(16)]
        norm = math.sqrt(sum(value * value for value in vector))
        vectors.append([value / norm for value in vector])
    return vectors


def _fixture_layout(vectors: list[list[float]], cluster_count: int) -> tuple[list[tuple[float, float]], list[int]]:
    count = len(vectors)
    labels = [min(cluster_count - 1, index * cluster_count // count) for index in range(count)]
    dimensions = [[vector[0], vector[1]] for vector in vectors]
    mins = [min(point[axis] for point in dimensions) for axis in (0, 1)]
    spans = [max(point[axis] for point in dimensions) - mins[axis] for axis in (0, 1)]
    coordinates = [tuple((point[axis] - mins[axis]) / spans[axis] if spans[axis] else 0.5 for axis in (0, 1)) for point in dimensions]
    return coordinates, labels


def _model_geometry(texts: list[str], model_name: str, model_revision: str | None, seed: int, cluster_count: int) -> tuple[list[list[float]], list[tuple[float, float]], list[int]]:
    try:
        import numpy as np
        import umap
        from sentence_transformers import SentenceTransformer
        from sklearn.cluster import KMeans
    except ImportError as error:
        raise RuntimeError("install vocab-atlas[build] and provide licensed source entries for a real pack") from error
    vectors = np.asarray(SentenceTransformer(model_name, revision=model_revision, device="cpu").encode(
        texts, batch_size=64, normalize_embeddings=True, show_progress_bar=True,
    ))
    projected = umap.UMAP(n_components=2, random_state=seed, transform_seed=seed, n_neighbors=min(15, len(texts) - 1), min_dist=0.1, compatibility_layout=True).fit_transform(vectors)
    mins = projected.min(axis=0)
    spans = projected.max(axis=0) - mins
    normalized = np.divide(projected - mins, spans, out=np.full_like(projected, 0.5), where=spans != 0)
    labels = KMeans(n_clusters=min(cluster_count, len(texts)), random_state=seed, n_init="auto").fit_predict(vectors)
    return vectors.tolist(), [tuple(point) for point in normalized.tolist()], labels.tolist()


def _cosine(left: list[float], right: list[float]) -> float:
    left_norm = math.sqrt(sum(value * value for value in left))
    right_norm = math.sqrt(sum(value * value for value in right))
    if not left_norm or not right_norm:
        return 0.0
    return sum(a * b for a, b in zip(left, right)) / (left_norm * right_norm)


def _top_neighbors(vectors: list[list[float]], entry_ids: list[str], fixture: bool) -> dict[str, list[str]]:
    if fixture:
        count = min(20, len(entry_ids) - 1)
        return {
            entry_id: [entry_ids[(index + offset) % len(entry_ids)] for offset in range(1, count + 1)]
            for index, entry_id in enumerate(entry_ids)
        }
    import numpy as np
    from sklearn.neighbors import NearestNeighbors

    count = min(21, len(entry_ids))
    _, indices = NearestNeighbors(n_neighbors=count, metric="cosine", algorithm="brute").fit(np.asarray(vectors)).kneighbors()
    return {
        entry_ids[index]: [entry_ids[neighbor] for neighbor in indices[index] if neighbor != index][:20]
        for index in range(len(entry_ids))
    }


