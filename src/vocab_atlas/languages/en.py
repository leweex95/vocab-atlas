from __future__ import annotations

import unicodedata
from collections.abc import Iterable
from pathlib import Path
import re
from typing import Any


class EnglishAdapter:
    model_revision = "614241f622f53c4eeff9890bdc4f31cfecc418b3"
    pack_config = {
        "display_name": "English",
        "direction": "ltr",
        "default_locale": "en-GB",
        "pronunciation_variants": [
            {"id": "en-GB", "label": "UK", "locale": "en-GB"},
            {"id": "en-US", "label": "US", "locale": "en-US"},
        ],
        "assessment_prompt_templates": [
            "Describe a recent decision and explain why it mattered.",
            "Tell a short story about a plan that changed and what you learned.",
        ],
        "assessment_topic_templates": [
            "Tell me about an experience connected to {topic}. What happened, and what mattered to you?",
            "Describe a specific situation connected to {topic}. Walk through what you did and the steps or tools involved.",
            "Choose one concrete example connected to {topic}. Explain how it works, what can go wrong, and how you would handle it.",
        ],
    }

    def normalize_entry(self, raw: dict[str, Any]) -> dict[str, Any]:
        entry = dict(raw)
        entry["lemma"] = unicodedata.normalize("NFC", str(entry["lemma"]).strip())
        entry["forms"] = sorted({unicodedata.normalize("NFC", str(form).strip()) for form in entry.get("forms", []) if str(form).strip()})
        entry["senses"] = [dict(sense) for sense in entry.get("senses", [])]
        entry["pronunciations"] = [dict(item) for item in entry.get("pronunciations", [])]
        return entry

    def embedding_text(self, entry: dict[str, Any]) -> str:
        return "query: " + " ".join([entry["lemma"], *(sense.get("definition", "") for sense in entry["senses"])])

    def pronunciation_variants(self, config: dict[str, Any]) -> list[dict[str, str]]:
        return config.get("pronunciation_variants", [])

    def annotate_entry_ids(self, entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not self.pack_config.get("wordnet_inflections"):
            return entries
        from wordfreq import top_n_list

        original_forms = {entry["lemma"].casefold(): set(entry["forms"]) for entry in entries}
        add_attested_forms(entries, top_n_list("en", 500_000))
        annotated = annotate_inflected_entries(entries, original_forms, self.pack_config.get("wordnet_derivations", {}))[0]
        normalized = normalize_wordnet_markers(annotated)[0]
        add_wordfreq_scores(normalized)
        return normalized


def load_entries(config: dict[str, Any]) -> list[dict[str, Any]]:
    return merge_entries(config.get("frequency_entries", []), config.get("dictionary_entries", []))


def load_wordnet_entries(directory: str | Path, limit: int | None) -> list[dict[str, Any]]:
    from sklearn.feature_extraction.text import ENGLISH_STOP_WORDS
    from wordfreq import top_n_list

    root = Path(directory)
    candidates = top_n_list("en", max(50_000, (limit or 100_000) * 5))
    ranks: dict[str, int] = {}
    for rank, word in enumerate(candidates, 1):
        ranks.setdefault(unicodedata.normalize("NFC", word).casefold(), rank)
    entries: dict[str, dict[str, Any]] = {}
    pos_labels = {"n": "noun", "v": "verb", "a": "adjective", "s": "adjective", "r": "adverb"}
    for pos_code, filename in (("n", "data.noun"), ("v", "data.verb"), ("a", "data.adj"), ("s", "data.adj"), ("r", "data.adv")):
        for line in (root / filename).read_text(encoding="utf-8").splitlines():
            if not line or line[0].isspace():
                continue
            data, _, gloss = line.partition("|")
            fields = data.split()
            if fields[2] != pos_code:
                continue
            word_count = int(fields[3], 16)
            words = [fields[4 + 2 * index].replace("_", " ") for index in range(word_count)]
            examples = re.findall(r'"([^"\n]+)"', gloss)
            definition = re.sub(r'\s*;?\s*"[^"\n]+"', "", gloss).strip(" ;\t")
            for word in words:
                lemma = unicodedata.normalize("NFC", word.strip())
                key = lemma.casefold()
                rank = ranks.get(key)
                if not any(character.isalpha() for character in lemma):
                    continue
                if limit is None and " " in key:
                    continue
                if limit is not None and (rank is None or lemma != key or key in ENGLISH_STOP_WORDS):
                    continue
                entry = entries.setdefault(key, {
                    "source_key": f"wordnet-3.0:{key}",
                    "lemma": key if limit is None else lemma,
                    "frequency_rank": rank,
                    "forms": [],
                    "senses": [],
                    "pronunciations": [],
                })
                sense_id = f"{pos_code}{fields[0]}"
                if not any(sense["id"] == sense_id for sense in entry["senses"]):
                    entry["senses"].append({
                        "id": sense_id,
                        "pos": pos_labels[pos_code],
                        "definition": definition,
                        "examples": examples,
                        "source_id": "wordnet-3.0",
                    })

    for pos in ("noun", "verb", "adj", "adv"):
        exception_file = root / f"{pos}.exc"
        if not exception_file.exists():
            continue
        for line in exception_file.read_text(encoding="utf-8").splitlines():
            fields = line.split()
            if len(fields) < 2:
                continue
            inflected = unicodedata.normalize("NFC", fields[0].replace("_", " "))
            for base in fields[1:]:
                entry = entries.get(unicodedata.normalize("NFC", base.replace("_", " ")).casefold())
                if entry and inflected not in entry["forms"]:
                    entry["forms"].append(inflected)

    return sorted(entries.values(), key=lambda entry: (entry["frequency_rank"] is None, entry["frequency_rank"] or 0, entry["lemma"].casefold()))[:limit]


def load_wordnet_derivations(directory: str | Path) -> dict[str, set[str]]:
    derivations: dict[str, set[str]] = {}
    with (Path(directory) / "data.noun").open(encoding="utf-8") as source:
        for line in source:
            if not line or line[0].isspace():
                continue
            fields = line.partition("|")[0].split()
            pointer_index = 4 + 2 * int(fields[3], 16)
            for index in range(int(fields[pointer_index])):
                pointer = fields[pointer_index + 1 + 4 * index:pointer_index + 5 + 4 * index]
                if pointer[0] == "+" and pointer[2] == "v":
                    derivations.setdefault(f"n{fields[0]}", set()).add(f"v{pointer[1]}")
    return derivations


def consolidate_inflected_entries(
    entries: list[dict[str, Any]],
    exception_forms: dict[str, set[str]] | None = None,
    derivations: dict[str, set[str]] | None = None,
) -> tuple[list[dict[str, Any]], dict[str, str]]:
    by_lemma = {entry["lemma"].casefold(): entry for entry in entries}
    candidates: dict[str, list[dict[str, Any]]] = {}
    for base in entries:
        base_senses = {sense["id"] for sense in base["senses"]}
        for form in base["forms"]:
            inflected = by_lemma.get(form.casefold())
            if not inflected or len(base["lemma"]) >= len(inflected["lemma"]):
                continue
            shared = {sense["id"] for sense in inflected["senses"] if sense["id"] in base_senses}
            if not shared:
                continue
            if exception_forms is not None and form not in exception_forms.get(base["lemma"].casefold(), set()):
                plural = form.casefold().endswith("s") and any(sense.startswith("n") for sense in shared)
                gerund = form.casefold().endswith("ing") and any((derivations or {}).get(sense, set()) & base_senses for sense in shared)
                if not plural and not gerund:
                    continue
            candidates.setdefault(inflected["lemma"].casefold(), []).append(base)

    aliases: dict[str, str] = {}
    for lemma, bases in candidates.items():
        base = min(bases, key=lambda entry: (len(entry["lemma"]), entry.get("frequency_rank") is None, entry.get("frequency_rank") or 0))
        aliases[lemma] = base["lemma"].casefold()
    for lemma in aliases:
        while aliases[lemma] in aliases:
            aliases[lemma] = aliases[aliases[lemma]]

    merged = {lemma: {**entry, "forms": list(entry["forms"]), "senses": list(entry["senses"])} for lemma, entry in by_lemma.items() if lemma not in aliases}
    for lemma, base_lemma in aliases.items():
        inflected = by_lemma[lemma]
        base = merged[base_lemma]
        base["forms"] = sorted(set(base["forms"]) | {inflected["lemma"]} | set(inflected["forms"]))
        sense_ids = {sense["id"] for sense in base["senses"]}
        base["senses"].extend(sense for sense in inflected["senses"] if sense["id"] not in sense_ids)
    return [merged[entry["lemma"].casefold()] for entry in entries if entry["lemma"].casefold() in merged], aliases


def annotate_inflected_entries(
    entries: list[dict[str, Any]],
    exception_forms: dict[str, set[str]] | None = None,
    derivations: dict[str, set[str]] | None = None,
) -> tuple[list[dict[str, Any]], dict[str, str]]:
    merged, aliases = consolidate_inflected_entries(entries, exception_forms, derivations)
    bases = {entry["lemma"].casefold(): entry for entry in merged}
    annotated = []
    id_aliases = {}
    for entry in entries:
        lemma = entry["lemma"].casefold()
        if lemma in aliases:
            base = bases[aliases[lemma]]
            id_aliases[entry["id"]] = base["id"]
            annotated.append({**entry, "canonical_id": base["id"]})
        else:
            annotated.append(bases[lemma])
    return annotated, id_aliases


def normalize_wordnet_markers(entries: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], dict[str, str]]:
    result = [{**entry, "forms": list(entry["forms"]), "senses": list(entry["senses"])} for entry in entries]
    by_id = {entry["id"]: entry for entry in result}
    by_lemma = {entry["lemma"].casefold(): entry for entry in result if not re.search(r"\((?:a|p|ip)\)$", entry["lemma"])}
    aliases: dict[str, str] = {}
    for entry in result:
        lemma = re.sub(r"\((?:a|p|ip)\)$", "", entry["lemma"])
        if lemma == entry["lemma"]:
            continue
        base = by_lemma.get(lemma.casefold())
        if base is None:
            entry["lemma"] = lemma
            by_lemma[lemma.casefold()] = entry
            continue
        if base.get("canonical_id"):
            base = by_id[base["canonical_id"]]
        entry["canonical_id"] = base["id"]
        aliases[entry["id"]] = base["id"]
        known_senses = {sense["id"] for sense in base["senses"]}
        base["senses"].extend(sense for sense in entry["senses"] if sense["id"] not in known_senses)
        base["forms"] = sorted(set(base["forms"]) | set(entry["forms"]))
    return result, aliases


def add_attested_forms(entries: list[dict[str, Any]], candidates: Iterable[str]) -> None:
    rules = {
        "noun": (("s", ""), ("ses", "s"), ("xes", "x"), ("zes", "z"), ("ches", "ch"), ("shes", "sh"), ("men", "man"), ("ies", "y")),
        "verb": (("s", ""), ("ies", "y"), ("es", "e"), ("es", ""), ("ed", "e"), ("ed", ""), ("ing", "e"), ("ing", "")),
        "adjective": (("er", ""), ("est", ""), ("er", "e"), ("est", "e")),
    }
    by_lemma = {entry["lemma"].casefold(): entry for entry in entries}
    forms = {lemma: set(entry["forms"]) for lemma, entry in by_lemma.items()}
    positions = {lemma: {sense["pos"] for sense in entry["senses"]} for lemma, entry in by_lemma.items()}
    for candidate in candidates:
        surface = unicodedata.normalize("NFC", candidate).casefold()
        if not surface or " " in surface:
            continue
        independent = by_lemma.get(surface)
        independent_senses = {sense["id"] for sense in independent["senses"]} if independent else set()
        for pos, replacements in rules.items():
            for suffix, replacement in replacements:
                if not surface.endswith(suffix):
                    continue
                base_lemma = surface[:-len(suffix)] + replacement
                base = by_lemma.get(base_lemma)
                if not base or len(base_lemma) < 3 or pos not in positions[base_lemma] or surface == base_lemma:
                    continue
                if pos == "verb" and suffix in {"ed", "ing"} and base["forms"]:
                    continue
                if pos == "verb" and suffix == "es" and not replacement and not base_lemma.endswith(("s", "x", "z", "ch", "sh", "o")):
                    continue
                if independent and not any(sense["id"] in independent_senses for sense in base["senses"]):
                    continue
                forms[base_lemma].add(surface)
    for lemma, entry in by_lemma.items():
        entry["forms"] = sorted(forms[lemma])


def add_wordfreq_scores(entries: list[dict[str, Any]]) -> None:
    from wordfreq import zipf_frequency

    for entry in entries:
        score = zipf_frequency(entry["lemma"], "en")
        entry["frequency_zipf"] = score if score > 0 else None


def merge_entries(
    frequency_entries: Iterable[dict[str, Any]],
    dictionary_entries: Iterable[dict[str, Any]],
) -> list[dict[str, Any]]:
    merged: dict[str, dict[str, Any]] = {}
    for source in frequency_entries:
        lemma = unicodedata.normalize("NFC", str(source.get("lemma", "")).strip())
        if not lemma:
            continue
        key = lemma.casefold()
        entry = merged.setdefault(key, {
            "source_key": str(source.get("source_key", key)),
            "lemma": lemma,
            "frequency_rank": None,
            "forms": [],
            "senses": [],
            "pronunciations": [],
        })
        rank = source.get("frequency_rank")
        if isinstance(rank, int) and rank > 0 and (entry["frequency_rank"] is None or rank < entry["frequency_rank"]):
            entry["frequency_rank"] = rank
        entry["forms"].extend(source.get("forms", []))

    for source in dictionary_entries:
        lemma = unicodedata.normalize("NFC", str(source.get("lemma", "")).strip())
        if not lemma:
            continue
        key = lemma.casefold()
        entry = merged.setdefault(key, {
            "source_key": str(source.get("source_key", key)),
            "lemma": lemma,
            "frequency_rank": None,
            "forms": [],
            "senses": [],
            "pronunciations": [],
        })
        if not entry["frequency_rank"] and source.get("frequency_rank"):
            entry["frequency_rank"] = source["frequency_rank"]
        entry["forms"].extend(source.get("forms", []))
        known_senses = {sense.get("id") for sense in entry["senses"]}
        entry["senses"].extend(sense for sense in source.get("senses", []) if sense.get("id") not in known_senses)
        known_pronunciations = {(item.get("variant_id"), item.get("ipa")) for item in entry["pronunciations"]}
        entry["pronunciations"].extend(
            item for item in source.get("pronunciations", [])
            if (item.get("variant_id"), item.get("ipa")) not in known_pronunciations
        )

    return sorted(merged.values(), key=lambda entry: (entry["frequency_rank"] is None, entry["frequency_rank"] or 0, entry["lemma"].casefold()))
