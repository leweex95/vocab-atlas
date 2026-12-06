from __future__ import annotations

from pathlib import Path

from vocab_atlas.build import build_pack
from vocab_atlas.languages.ru import RussianAdapter, normalize_openrussian_records


def test_openrussian_entries_keep_source_levels_stress_forms_and_inflections(tmp_path: Path) -> None:
    records = [
        {
            "wordId": 34,
            "rank": 1,
            "bare": "человек",
            "accented": "челове'к",
            "level": "A1",
            "translations": ["person", "people"],
            "majorTranslations": ["person"],
            "pos": "noun",
        },
        {
            "wordId": 35,
            "rank": 2,
            "bare": "человек",
            "accented": "челове'к",
            "level": "B1",
            "translations": ["mankind"],
            "majorTranslations": ["mankind"],
            "pos": "other",
        },
        {
            "wordId": 36,
            "rank": 3,
            "bare": "unclassified",
            "accented": "unclassified",
            "level": None,
            "translations": ["not included"],
            "majorTranslations": ["not included"],
            "pos": "noun",
        },
    ]

    entries = normalize_openrussian_records(records, {"человек": {"люди", "человека"}}, limit=3)

    assert len(entries) == 1
    assert entries[0]["lemma"] == "человек"
    assert entries[0]["frequency_rank"] == 1
    assert entries[0]["cefr_level"] == "A1"
    assert entries[0]["cefr_source"] == "openrussian-api"
    assert entries[0]["cefr_basis"] == "source"
    assert entries[0]["stress_form"] == "челове\u0301к"
    assert entries[0]["forms"] == ["люди", "человека"]
    assert {sense["pos"] for sense in entries[0]["senses"]} == {"noun", "other"}


def test_russian_entries_satisfy_the_shared_pack_contract(tmp_path: Path) -> None:
    entry = normalize_openrussian_records([{
        "wordId": 34,
        "rank": 1,
        "bare": "человек",
        "accented": "челове'к",
        "level": "A1",
        "translations": ["person"],
        "majorTranslations": ["person"],
        "pos": "noun",
    }], {}, limit=1)[0]
    adapter = RussianAdapter()
    adapter.pack_config = {
        **adapter.pack_config,
        "sources": [{"id": "openrussian-api", "name": "OpenRussian API", "version": "test", "license": "CC-BY-SA-4.0", "url": "https://en.openrussian.org/dictionary-data", "transformations": "test fixture"}],
    }

    result = build_pack([entry], tmp_path / "ru", "ru", adapter, fixture=True)

    assert result["manifest"]["language_id"] == "ru"
    assert result["manifest"]["frequency_scale"] == "openrussian-wordlist-rank"
    assert result["entries"][0]["cefr_level"] == "A1"