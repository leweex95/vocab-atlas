from __future__ import annotations

import csv
import hashlib
import json
import unicodedata
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


LEVELS = ("A1", "A2", "B1", "B2", "C1", "C2")
API_URL = "https://api.openrussian.org/api/wordlists/all"
_FORM_CHECKSUMS = {
    "adjectives.csv": "89ab5d10dcd2f21f6b485de704aef372f32251468e3aa96f18b21e259f26b80a",
    "nouns.csv": "c388f9e6dde51932832be8d7e9afdbe9f0acee72fcf70677f0fe25ea61293c84",
    "others.csv": "9f22a16b17fc9a564298112168b667fced11aafb254ccebf5b7544fc37cdaa92",
    "verbs.csv": "8659de6799b949fb35f080b08088fb7d347ed300490954ebb380a31642646e1d",
}
_FORM_COLUMNS = {"comparative", "superlative"}


class RussianAdapter:
    pack_config = {
        "display_name": "Russian",
        "direction": "ltr",
        "default_locale": "ru-RU",
        "pack_version": "1.0.0",
        "frequency_scale": "openrussian-wordlist-rank",
        "pronunciation_variants": [{"id": "ru-RU", "label": "Russian", "locale": "ru-RU"}],
        "assessment_prompt_templates": [
            "Расскажи о своём обычном дне и о том, что тебе нравится.",
            "Опиши недавнюю ситуацию и объясни, что произошло дальше.",
        ],
        "assessment_topic_templates": [
            "Расскажи о теме «{topic}» на конкретном примере.",
            "Опиши ситуацию, связанную с темой «{topic}», и объясни, что ты сделал.",
        ],
    }

    def normalize_entry(self, raw: dict[str, Any]) -> dict[str, Any]:
        entry = dict(raw)
        entry["lemma"] = unicodedata.normalize("NFC", str(entry["lemma"]).strip())
        entry["forms"] = sorted({unicodedata.normalize("NFC", str(form).strip()) for form in entry.get("forms", []) if str(form).strip()})
        entry["senses"] = [dict(sense) for sense in entry.get("senses", [])]
        entry["pronunciations"] = [dict(item) for item in entry.get("pronunciations", [])]
        if entry.get("stress_form"):
            entry["stress_form"] = unicodedata.normalize("NFC", entry["stress_form"])
        return entry

    def embedding_text(self, entry: dict[str, Any]) -> str:
        return "query: " + " ".join([entry["lemma"], *(sense.get("definition", "") for sense in entry["senses"])])

    def pronunciation_variants(self, config: dict[str, Any]) -> list[dict[str, str]]:
        return config.get("pronunciation_variants", [])


def fetch_openrussian_api_slice(output: str | Path, limit: int = 10_000) -> dict[str, Any]:
    if limit < 1:
        raise ValueError("limit must be positive")
    first_page = _fetch_page(0)
    page_size = len(first_page["entries"])
    if page_size == 0:
        raise ValueError("OpenRussian API returned an empty first page")
    total = first_page["total"]
    starts = list(range(page_size, limit, page_size))
    pages = {0: first_page["entries"]}
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = {pool.submit(_fetch_page, start): start for start in starts}
        for future in as_completed(futures):
            pages[futures[future]] = future.result()["entries"]

    entries = [entry for start in sorted(pages) for entry in pages[start]][:limit]
    entries.sort(key=lambda entry: entry["rank"])
    if len(entries) != limit or [entry["rank"] for entry in entries] != list(range(1, limit + 1)):
        raise ValueError("OpenRussian API pages were incomplete or contained duplicate ranks")
    payload = {
        "source": "OpenRussian API wordlist",
        "retrieved_at": datetime.now(timezone.utc).isoformat(),
        "source_url": API_URL,
        "total_source_rows": total,
        "slice": f"rank 1-{limit}",
        "entries": entries,
    }
    target = Path(output)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    return payload


def load_openrussian_entries(api_path: str | Path, forms_dir: str | Path, limit: int = 10_000) -> list[dict[str, Any]]:
    payload = json.loads(Path(api_path).read_text(encoding="utf-8"))
    raw_entries = payload.get("entries")
    if not isinstance(raw_entries, list) or len(raw_entries) < limit:
        raise ValueError(f"OpenRussian source must contain at least {limit} ranked records")
    ranks = [entry.get("rank") for entry in raw_entries[:limit]]
    if ranks != list(range(1, limit + 1)):
        raise ValueError("OpenRussian source must contain contiguous ranks starting at 1")

    forms_by_lemma = _load_forms(forms_dir)
    return normalize_openrussian_records(raw_entries[:limit], forms_by_lemma, limit)


def normalize_openrussian_records(
    raw_entries: list[dict[str, Any]],
    forms_by_lemma: dict[str, set[str]],
    limit: int = 10_000,
) -> list[dict[str, Any]]:
    grouped: dict[str, dict[str, Any]] = {}
    for record in raw_entries[:limit]:
        level = str(record.get("level") or "").upper()
        if level not in LEVELS:
            continue
        lemma = unicodedata.normalize("NFC", str(record.get("bare", "")).strip())
        translations = record.get("majorTranslations") or record.get("translations") or []
        translations = [str(value).strip() for value in translations if str(value).strip()]
        if not lemma or not translations:
            continue
        key = lemma.casefold()
        stress_form = _stress_form(str(record.get("accented") or lemma))
        entry = grouped.setdefault(key, {
            "source_key": f"openrussian:{key}",
            "lemma": lemma,
            "frequency_rank": int(record["rank"]),
            "forms": sorted(forms_by_lemma.get(key, set())),
            "senses": [],
            "pronunciations": [],
            "stress_form": stress_form if "\u0301" in stress_form else None,
            "cefr_level": level,
            "cefr_source": "openrussian-api",
            "cefr_basis": "source",
        })
        entry["frequency_rank"] = min(entry["frequency_rank"], int(record["rank"]))
        if LEVELS.index(level) < LEVELS.index(entry["cefr_level"]):
            entry["cefr_level"] = level
        sense_id = f"or-{record.get('wordId', record['rank'])}"
        if not any(sense["id"] == sense_id for sense in entry["senses"]):
            entry["senses"].append({
                "id": sense_id,
                "pos": str(record.get("pos") or "other"),
                "definition": "; ".join(translations),
                "examples": [],
                "source_id": "openrussian-api",
            })
    return sorted(grouped.values(), key=lambda entry: (entry["frequency_rank"], entry["lemma"].casefold()))


def source_records(api_path: str | Path, forms_dir: str | Path) -> list[dict[str, Any]]:
    api_file = Path(api_path)
    forms_root = Path(forms_dir)
    forms_checksums = {name: _sha256(forms_root / name) for name in sorted(_FORM_CHECKSUMS)}
    payload = json.loads(api_file.read_text(encoding="utf-8"))
    return [
        {
            "id": "openrussian-api",
            "name": "OpenRussian.org Russian wordlist API",
            "version": f"retrieved {payload.get('retrieved_at', 'unknown')}; ranks 1-10,000",
            "license": "CC-BY-SA-4.0",
            "url": "https://en.openrussian.org/dictionary-data",
            "api_url": API_URL,
            "archive_sha256": _sha256(api_file),
            "attribution": "OpenRussian.org, Russian dictionary data; data sources include Wiktionary and OpenRussian contributors.",
            "transformations": "Retained API records with explicit A1-C2 levels within ranks 1-10,000; grouped duplicate headwords into one entry with POS senses; major English translations used as glosses. No audio or example sentences copied.",
        },
        {
            "id": "openrussian-forms-backup",
            "name": "OpenRussian.org inflection CSV backup",
            "version": "GitHub CSV backup, files last updated 2020-09-09",
            "license": "CC-BY-SA-4.0",
            "url": "https://github.com/Badestrand/russian-dictionary",
            "file_sha256": forms_checksums,
            "attribution": "OpenRussian.org, Russian dictionary data.",
            "transformations": "Matching noun declensions, verb forms, and adjective forms added as unaccented surface forms; audio URLs are not used.",
        },
        {
            "id": "multilingual-e5-small",
            "name": "intfloat/multilingual-e5-small",
            "version": "614241f622f53c4eeff9890bdc4f31cfecc418b3",
            "license": "MIT",
            "url": "https://huggingface.co/intfloat/multilingual-e5-small/tree/614241f622f53c4eeff9890bdc4f31cfecc418b3",
            "transformations": "Pinned multilingual embeddings over Russian lemmas and English glosses for UMAP, clustering, and cosine neighbors.",
        },
    ]


def _fetch_page(start: int) -> dict[str, Any]:
    url = API_URL + "?" + urllib.parse.urlencode({"start": start, "lang": "en"})
    request = urllib.request.Request(url, headers={"User-Agent": "VocabAtlas offline pack builder"})
    with urllib.request.urlopen(request, timeout=45) as response:
        result = json.load(response).get("result", {})
    if not isinstance(result.get("entries"), list) or not isinstance(result.get("total"), int):
        raise ValueError(f"invalid OpenRussian API response at start={start}")
    return result


def _load_forms(directory: str | Path) -> dict[str, set[str]]:
    root = Path(directory)
    forms: dict[str, set[str]] = {}
    for filename, expected_hash in _FORM_CHECKSUMS.items():
        path = root / filename
        if _sha256(path) != expected_hash:
            raise ValueError(f"checksum mismatch for OpenRussian forms file: {filename}")
        with path.open(encoding="utf-8-sig", newline="") as source:
            for row in csv.DictReader(source, delimiter="\t"):
                lemma = _plain_form(row.get("bare", ""))
                if not lemma:
                    continue
                entry_forms = forms.setdefault(lemma.casefold(), set())
                for column, value in row.items():
                    if not isinstance(column, str) or not value:
                        continue
                    if column.startswith(("sg_", "pl_", "decl_", "short_", "past_", "presfut_", "imperative_")) or column in _FORM_COLUMNS:
                        entry_forms.update(_plain_form(form) for form in value.split(";") if _plain_form(form))
    return forms


def _plain_form(value: str) -> str:
    return unicodedata.normalize("NFC", value.replace("'", "").replace("\u0301", "").strip())


def _stress_form(value: str) -> str:
    output = []
    for character in value.strip():
        if character == "'" or character == "\u0301":
            if output:
                output[-1] += "\u0301"
        else:
            output.append(character)
    return unicodedata.normalize("NFC", "".join(output))


def _sha256(path: Path) -> str:
    if not path.is_file():
        raise FileNotFoundError(f"missing OpenRussian source file: {path}")
    return hashlib.sha256(path.read_bytes()).hexdigest()