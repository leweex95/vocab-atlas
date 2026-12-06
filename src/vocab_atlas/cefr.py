from __future__ import annotations

import hashlib
import io
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path
from typing import Any


LEVELS = ("A1", "A2", "B1", "B2", "C1", "C2")
SOURCE_IDS = ("cefr-j-v1.6", "kelly-2013", "cefr-frequency-estimate")
_CHECKSUMS = {
    "cefrj-wordlist-v1.6.zip": "c837d2c00ab8954ed8db48e79afd8ef37099570295fec36950dbf9322303a37a",
    "en_m3.xls": "582f8a1088df04e94defee24d80db7930e8f2b13054f8709a2a2dd188c1f4ac3",
    "ru_m3.xls": "d5ca7ccc0799ef90fc3a4f563da0adc822cf0693e8b91dff058b67658f7aa9c9",
}
_POS = {
    "n": "noun", "noun": "noun", "v": "verb", "verb": "verb",
    "adj": "adjective", "adjective": "adjective", "adv": "adverb", "adverb": "adverb",
    "det": "determiner", "determiner": "determiner", "article": "determiner",
    "adpos": "preposition", "preposition": "preposition", "prep": "preposition",
    "con": "conjunction", "conjunction": "conjunction", "pron": "pronoun", "pronoun": "pronoun",
    "interj": "interjection", "interjection": "interjection", "miscellaneous": "other", "misc": "other",
}


def load_cefr_labels(
    language_id: str,
    source_dir: str | Path,
    *,
    include_kelly: bool = True,
) -> dict[tuple[str, str], list[tuple[int, str, str]]]:
    if language_id not in {"en", "ru"}:
        raise ValueError("CEFR source data is available for en and ru")
    root = Path(source_dir)
    labels: dict[tuple[str, str], list[tuple[int, str, str]]] = defaultdict(list)

    if language_id == "en":
        archive = _verified_file(root / "cefrj-wordlist-v1.6.zip")
        import openpyxl

        with zipfile.ZipFile(archive) as source:
            workbook = openpyxl.load_workbook(io.BytesIO(source.read("CEFR-J Wordlist Ver1.6.xlsx")), read_only=True, data_only=True)
            for row in workbook["ALL_sep"].iter_rows(min_row=2, values_only=True):
                if row[0] and row[1] and row[2]:
                    _add_label(labels, row[0], row[1], row[2], "cefr-j-v1.6", 0)
            workbook.close()

    if include_kelly:
        workbook_path = _verified_file(root / f"{language_id}_m3.xls")
        import xlrd

        sheet = xlrd.open_workbook(str(workbook_path)).sheet_by_index(0)
        for row_index in range(1, sheet.nrows):
            if language_id == "en":
                lemma, pos, level = sheet.cell_value(row_index, 1), sheet.cell_value(row_index, 2), sheet.cell_value(row_index, 3)
            else:
                lemma, level, pos = sheet.cell_value(row_index, 0), sheet.cell_value(row_index, 1), sheet.cell_value(row_index, 2)
            level = str(level).replace(chr(8220), "").replace(chr(8221), "").strip().upper()
            if level in LEVELS:
                _add_label(labels, lemma, pos, level, "kelly-2013", 1)

    return dict(labels)


def annotate_entries(
    entries: list[dict[str, Any]],
    labels: dict[tuple[str, str], list[tuple[int, str, str]]],
) -> dict[str, int]:
    source_matches = {entry["id"]: _source_match(entry, labels) for entry in entries}
    by_id = {entry["id"]: entry for entry in entries}
    counts = {"source_matched": 0, "inherited": 0, "unclassified": 0}

    for entry in entries:
        if entry.get("canonical_id") in by_id:
            continue
        match = source_matches[entry["id"]]
        if match:
            level, source_id = match
            entry["cefr_level"] = level
            entry["cefr_source"] = source_id
            entry["cefr_basis"] = "source"
            counts["source_matched"] += 1
        else:
            entry.pop("cefr_level", None)
            entry.pop("cefr_source", None)
            entry.pop("cefr_basis", None)
            counts["unclassified"] += 1

    for entry in entries:
        canonical = by_id.get(entry.get("canonical_id"))
        if canonical is None:
            continue
        if canonical.get("cefr_level"):
            entry["cefr_level"] = canonical["cefr_level"]
            entry["cefr_source"] = canonical["cefr_source"]
            entry["cefr_basis"] = "inherited"
            counts["inherited"] += 1
        else:
            entry.pop("cefr_level", None)
            entry.pop("cefr_source", None)
            entry.pop("cefr_basis", None)
            counts["unclassified"] += 1

    return counts


def source_records(language_id: str, *, include_kelly: bool = True) -> list[dict[str, Any]]:
    records = []
    if language_id == "en":
        records.append({
            "id": "cefr-j-v1.6",
            "name": "CEFR-J Wordlist Version 1.6",
            "version": "1.6",
            "license": "Copyright Tono Laboratory, Tokyo University of Foreign Studies; research and commercial use permitted with attribution",
            "url": "https://www.cefr-j.org/download.html",
            "archive_sha256": _CHECKSUMS["cefrj-wordlist-v1.6.zip"],
            "attribution": "The CEFR-J Wordlist Version 1.6. Compiled by Yukio Tono, Tokyo University of Foreign Studies.",
            "transformations": "English headword and part-of-speech CEFR assignments from the ALL_sep sheet; source matches take precedence over Kelly matches.",
        })
    if include_kelly:
        records.append({
            "id": "kelly-2013",
            "name": "Kelly Project learner frequency list",
            "version": "English/Russian m3 list",
            "license": "CC-BY-NC-SA-2.0",
            "url": "https://ssharoff.github.io/kelly/",
            "archive_sha256": _CHECKSUMS[f"{language_id}_m3.xls"],
            "attribution": "Kilgarriff et al. (2014), Corpus-based vocabulary lists for language learners for nine languages; English and Russian lists by the Kelly Project.",
            "transformations": f"{language_id} lemma, part-of-speech, frequency, and CEFR records; matched by normalized lemma and part of speech.",
        })
    return records


def _verified_file(path: Path) -> Path:
    expected = _CHECKSUMS.get(path.name)
    if expected is None or not path.is_file():
        raise FileNotFoundError(f"missing expected CEFR source file: {path}")
    actual = hashlib.sha256(path.read_bytes()).hexdigest()
    if actual != expected:
        raise ValueError(f"checksum mismatch for CEFR source file: {path.name}")
    return path


def _add_label(
    labels: dict[tuple[str, str], list[tuple[int, str, str]]],
    lemma: Any,
    pos: Any,
    level: Any,
    source_id: str,
    priority: int,
) -> None:
    normalized_lemma = unicodedata.normalize("NFC", str(lemma).strip()).casefold()
    normalized_pos = _POS.get(str(pos).strip().casefold(), str(pos).strip().casefold())
    normalized_level = str(level).strip().upper()
    if normalized_lemma and normalized_pos and normalized_level in LEVELS:
        record = (priority, normalized_level, source_id)
        if record not in labels[(normalized_lemma, normalized_pos)]:
            labels[(normalized_lemma, normalized_pos)].append(record)


def _source_match(entry: dict[str, Any], labels: dict[tuple[str, str], list[tuple[int, str, str]]]) -> tuple[str, str] | None:
    candidates = []
    lemma = unicodedata.normalize("NFC", entry["lemma"]).casefold()
    for sense in entry.get("senses", []):
        pos = _POS.get(str(sense.get("pos", "")).casefold(), str(sense.get("pos", "")).casefold())
        candidates.extend(labels.get((lemma, pos), []))
    if not candidates:
        return None
    _, level, source_id = min(candidates, key=lambda candidate: (candidate[0], LEVELS.index(candidate[1])))
    return level, source_id


