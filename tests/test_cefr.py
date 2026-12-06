from __future__ import annotations

from vocab_atlas.cefr import annotate_entries, source_records


def test_cefrj_only_source_metadata_omits_noncommercial_kelly_data() -> None:
    sources = source_records("en", include_kelly=False)

    assert [source["id"] for source in sources] == ["cefr-j-v1.6"]


def test_annotation_matches_pos_inherits_aliases_and_leaves_unmatched_entries_unclassified() -> None:
    entries = [
        {"id": "source", "lemma": "word", "senses": [{"pos": "noun"}]},
        {"id": "mismatch", "lemma": "word", "senses": [{"pos": "verb"}]},
    ]
    entries.extend([
        {"id": "alias", "lemma": "word-alias", "canonical_id": "source", "senses": []},
    ])
    labels = {("word", "noun"): [(0, "A2", "cefr-j-v1.6"), (1, "C1", "kelly-2013")]}

    counts = annotate_entries(entries, labels)
    by_id = {entry["id"]: entry for entry in entries}

    assert counts == {"source_matched": 1, "inherited": 1, "unclassified": 1}
    assert by_id["source"]["cefr_level"] == "A2"
    assert by_id["source"]["cefr_source"] == "cefr-j-v1.6"
    assert "cefr_level" not in by_id["mismatch"]
    assert by_id["alias"]["cefr_level"] == "A2"
    assert by_id["alias"]["cefr_basis"] == "inherited"