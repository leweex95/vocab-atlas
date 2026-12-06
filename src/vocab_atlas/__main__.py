from __future__ import annotations

import argparse
import hashlib
import json
import shutil
from pathlib import Path

from .build import build_pack, fixture_entries, worker_assets
from .cefr import SOURCE_IDS, annotate_entries, load_cefr_labels, source_records
from .contracts import validate_pack
from .languages.en import EnglishAdapter, add_attested_forms, add_wordfreq_scores, annotate_inflected_entries, load_entries, load_wordnet_derivations, load_wordnet_entries, normalize_wordnet_markers
from .languages.ru import RussianAdapter, fetch_openrussian_api_slice, load_openrussian_entries, source_records as russian_source_records


E5_MODEL = "intfloat/multilingual-e5-small"
E5_REVISION = "614241f622f53c4eeff9890bdc4f31cfecc418b3"
WORDNET_ARCHIVE_SHA256 = "640db279c949a88f61f851dd54ebbb22d003f8b90b85267042ef85a3781d3a52"


def main() -> None:
    parser = argparse.ArgumentParser(prog="vocab-atlas")
    commands = parser.add_subparsers(dest="command", required=True)
    build = commands.add_parser("build")
    build.add_argument("--lang", default="en")
    build.add_argument("--out", type=Path, required=True)
    build.add_argument("--limit", type=int, default=10000)
    build.add_argument("--fixture", action="store_true", help="build clearly synthetic test data")
    build.add_argument("--input", type=Path)
    build.add_argument("--sources", type=Path)
    build.add_argument("--wordnet-dir", type=Path, help="directory of extracted, licensed WordNet 3.0 files")
    build.add_argument("--all-wordnet", action="store_true", help="include all available single-word WordNet lemmas, including unranked entries")
    build.add_argument("--openrussian-api", type=Path)
    build.add_argument("--openrussian-forms-dir", type=Path, default=Path(".cache/russian/openrussian"))
    build.add_argument("--model", default=E5_MODEL)
    build.add_argument("--model-revision", default=E5_REVISION)
    validate = commands.add_parser("validate")
    validate.add_argument("pack", type=Path)
    annotate = commands.add_parser("annotate-inflections")
    annotate.add_argument("pack", type=Path)
    annotate.add_argument("--out", type=Path, required=True)
    annotate.add_argument("--wordnet-dir", type=Path, required=True)
    frequency = commands.add_parser("enrich-frequency")
    frequency.add_argument("pack", type=Path)
    frequency.add_argument("--out", type=Path, required=True)
    cefr = commands.add_parser("enrich-cefr")
    cefr.add_argument("pack", type=Path)
    cefr.add_argument("--lang", choices=("en", "ru"), required=True)
    cefr.add_argument("--sources-dir", type=Path, default=Path(".cache/cefr"))
    cefr.add_argument("--cefrj-only", action="store_true", help="use commercial-use CEFR-J labels only; omit noncommercial Kelly data")
    cefr.add_argument("--out", type=Path, required=True)
    fetch_russian = commands.add_parser("fetch-russian-source")
    fetch_russian.add_argument("--out", type=Path, required=True)
    fetch_russian.add_argument("--limit", type=int, default=10_000)
    args = parser.parse_args()

    if args.command == "validate":
        pack = validate_pack(args.pack)
        print(f"Valid {pack['manifest']['language_id']} pack: {len(pack['entries'])} entries")
        return
    if args.command == "enrich-cefr":
        source = validate_pack(args.pack)
        if source["manifest"]["language_id"] != args.lang:
            parser.error("--lang must match the input pack language")
        if args.cefrj_only and args.lang != "en":
            parser.error("--cefrj-only is only available for English")
        if args.pack.resolve() == args.out.resolve():
            parser.error("--out must differ from the input pack")
        include_kelly = not args.cefrj_only
        counts = annotate_entries(source["entries"], load_cefr_labels(args.lang, args.sources_dir, include_kelly=include_kelly))
        sources = [item for item in source["sources"] if item.get("id") not in SOURCE_IDS]
        sources.extend(source_records(args.lang, include_kelly=include_kelly))
        manifest = source["manifest"]
        manifest["pack_version"] = "0.3.7"
        manifest["cefr_coverage"] = counts
        args.out.mkdir(parents=True, exist_ok=True)
        updated_records = {"entries": source["entries"], "sources": sources}
        for name, asset in manifest["assets"].items():
            target = args.out / asset["path"]
            target.parent.mkdir(parents=True, exist_ok=True)
            if name in updated_records:
                data = (json.dumps(updated_records[name], ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
                target.write_bytes(data)
                asset["sha256"] = hashlib.sha256(data).hexdigest()
            else:
                shutil.copyfile(args.pack / asset["path"], target)
        for filename, value in worker_assets(source["entries"], source["neighbors"]).items():
            data = (json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
            (args.out / filename).write_bytes(data)
            manifest["assets"][filename.removesuffix(".json")] = {
                "path": filename,
                "sha256": hashlib.sha256(data).hexdigest(),
            }
        (args.out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        validate_pack(args.out)
        print(f"Applied CEFR source matches to {len(source['entries'])} {args.lang} entries: {counts}; output: {args.out}")
        return
    if args.command == "fetch-russian-source":
        payload = fetch_openrussian_api_slice(args.out, args.limit)
        print(f"Fetched {len(payload['entries'])} OpenRussian entries (ranks 1-{args.limit}) to {args.out}")
        return
    if args.command == "enrich-frequency":
        source = validate_pack(args.pack)
        if source["manifest"]["language_id"] != "en" or not any(item.get("id") == "wordfreq-3.1.1" for item in source["sources"]):
            parser.error("frequency enrichment requires an English pack sourced from wordfreq 3.1.1")
        if args.pack.resolve() == args.out.resolve():
            parser.error("--out must differ from the input pack")
        add_wordfreq_scores(source["entries"])
        for item in source["sources"]:
            if item.get("id") == "wordfreq-3.1.1":
                item["transformations"] = item["transformations"].rstrip(".") + "; Zipf frequency scores computed for available lemmas."
        manifest = source["manifest"]
        manifest["pack_version"] = "0.3.6"
        manifest["frequency_scale"] = "wordfreq-zipf"
        manifest["assessment_topic_templates"] = EnglishAdapter.pack_config["assessment_topic_templates"]
        args.out.mkdir(parents=True, exist_ok=True)
        for name, asset in manifest["assets"].items():
            target = args.out / asset["path"]
            target.parent.mkdir(parents=True, exist_ok=True)
            if name in {"entries", "sources"}:
                data = (json.dumps(source[name], ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
                target.write_bytes(data)
                asset["sha256"] = hashlib.sha256(data).hexdigest()
            else:
                shutil.copyfile(args.pack / asset["path"], target)
        for filename, value in worker_assets(source["entries"], source["neighbors"]).items():
            data = (json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
            (args.out / filename).write_bytes(data)
            manifest["assets"][filename.removesuffix(".json")] = {"path": filename, "sha256": hashlib.sha256(data).hexdigest()}
        (args.out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        validate_pack(args.out)
        print(f"Added wordfreq Zipf scores to {sum(entry['frequency_zipf'] is not None for entry in source['entries'])} entries at {args.out}")
        return
    if args.command == "annotate-inflections":
        from wordfreq import top_n_list

        source = validate_pack(args.pack)
        if source["manifest"]["language_id"] != "en":
            parser.error("inflection annotation requires an English WordNet pack")
        if any(entry.get("canonical_id") for entry in source["entries"]):
            parser.error("input pack already contains inflection aliases")
        if args.pack.resolve() == args.out.resolve():
            parser.error("--out must differ from the input pack")
        entries = source["entries"]
        exception_forms = {entry["lemma"].casefold(): set(entry["forms"]) for entry in entries}
        add_attested_forms(entries, top_n_list("en", 500_000))
        entries, aliases = annotate_inflected_entries(entries, exception_forms, load_wordnet_derivations(args.wordnet_dir))
        entries, marker_aliases = normalize_wordnet_markers(entries)
        aliases.update(marker_aliases)
        for item in source["sources"]:
            if item.get("id") == "wordnet-3.0":
                item["transformations"] = "Single-word synsets, glosses, examples, exception-file inflections, and noun-to-verb derivational links; supported inflections and adjective syntax markers retain their IDs as aliases of base entries. No IPA is provided by WordNet."
            elif item.get("id") == "wordfreq-3.1.1":
                item["transformations"] = "Top-N English list used for available frequency ranks and attestation of regular inflection forms."
        manifest = source["manifest"]
        manifest["pack_version"] = "0.3.3"
        args.out.mkdir(parents=True, exist_ok=True)
        for name, value in (("entries", entries), ("clusters", source["clusters"]), ("neighbors", source["neighbors"]), ("sources", source["sources"])):
            asset = manifest["assets"][name]
            data = (json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
            (args.out / asset["path"]).write_bytes(data)
            asset["sha256"] = hashlib.sha256(data).hexdigest()
        (args.out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        validate_pack(args.out)
        print(f"Annotated {len(aliases)} inflection and marker aliases at {args.out}")
        return
    if args.limit < 1:
        parser.error("--limit must be positive")
    if args.all_wordnet and not args.wordnet_dir:
        parser.error("--all-wordnet requires --wordnet-dir")
    if args.fixture:
        if args.input or args.sources or args.wordnet_dir or args.all_wordnet:
            parser.error("--fixture cannot be combined with real source arguments")
        entries = fixture_entries(args.limit)
        adapter = EnglishAdapter()
        adapter.pack_config = {**adapter.pack_config, "display_name": f"Synthetic {args.limit}-entry demo"}
        result = build_pack(entries, args.out, args.lang, adapter, fixture=True)
    elif args.lang == "ru":
        if args.input or args.sources or args.wordnet_dir or args.all_wordnet:
            parser.error("Russian production builds use --openrussian-api, not English source options")
        if not args.openrussian_api:
            parser.error("Russian production builds require --openrussian-api")
        adapter = RussianAdapter()
        adapter.pack_config = {
            **adapter.pack_config,
            "sources": russian_source_records(args.openrussian_api, args.openrussian_forms_dir),
        }
        entries = load_openrussian_entries(args.openrussian_api, args.openrussian_forms_dir, args.limit)
        if not entries:
            parser.error("the OpenRussian source slice has no CEFR-tagged entries with translations")
        result = build_pack(entries, args.out, args.lang, adapter, model_name=args.model, model_revision=args.model_revision)
    else:
        if args.lang != "en":
            parser.error("only the English production adapter is configured")
        adapter = EnglishAdapter()
        if args.wordnet_dir:
            license_path = args.wordnet_dir.parent / "LICENSE"
            if not (args.wordnet_dir / "data.noun").is_file() or not license_path.is_file():
                parser.error("--wordnet-dir must contain WordNet 3.0 data files and its LICENSE notice")
            sources = [
                {
                    "id": "wordnet-3.0",
                    "name": "Princeton WordNet",
                    "version": "3.0",
                    "license": "WordNet 3.0 License",
                    "url": "https://wordnet.princeton.edu/license-and-commercial-use",
                    "archive_sha256": WORDNET_ARCHIVE_SHA256,
                    "transformations": "Synsets, gloss definitions, quoted examples, exception-file inflections, and noun-to-verb derivational links; " + ("all single-word lemmas, with wordfreq 3.1.1 ranks where available." if args.all_wordnet else "ranked by wordfreq 3.1.1.") + " Supported inflections and adjective syntax markers retain their IDs as aliases of base entries. No IPA is provided by WordNet.",
                    "license_notice": license_path.read_text(encoding="utf-8"),
                },
                {
                    "id": "wordfreq-3.1.1",
                    "name": "wordfreq English frequency list",
                    "version": "3.1.1 (data snapshot through approximately 2021)",
                    "license": "CC-BY-SA-4.0",
                    "url": "https://github.com/rspeer/wordfreq",
                    "attribution": "Robyn Speer; SUBTLEX authors; see wordfreq NOTICE.md and repository license page.",
                    "transformations": "Top-N English list used for available frequency ranks and attestation of regular inflection forms" + ("." if args.all_wordnet else ", as well as candidate selection."),
                },
                {
                    "id": "multilingual-e5-small",
                    "name": E5_MODEL,
                    "version": E5_REVISION,
                    "license": "MIT",
                    "url": f"https://huggingface.co/{E5_MODEL}/tree/{E5_REVISION}",
                    "transformations": "Pinned model revision; normalized lemma and WordNet gloss embeddings used for UMAP, KMeans, and cosine neighbors.",
                },
            ]
            entries = load_wordnet_entries(args.wordnet_dir, None if args.all_wordnet else args.limit)
            if not args.all_wordnet and len(entries) < args.limit:
                parser.error(f"sources provide only {len(entries)} ranked WordNet lemmas; {args.limit} requested")
            adapter.pack_config = {**adapter.pack_config, "display_name": "English", "sources": sources, "wordnet_inflections": True, "wordnet_derivations": load_wordnet_derivations(args.wordnet_dir), **({"pack_version": "0.3.6"} if args.all_wordnet else {})}
        else:
            if not args.input or not args.sources:
                parser.error("real builds require --wordnet-dir or both --input and --sources")
            source_manifest = json.loads(args.sources.read_text(encoding="utf-8"))
            if source_manifest.get("license_reviewed") is not True or not source_manifest.get("sources"):
                parser.error("source manifest must include license_reviewed: true and source records")
            adapter.pack_config = {**adapter.pack_config, "sources": source_manifest["sources"]}
            source_data = json.loads(args.input.read_text(encoding="utf-8"))
            entries = load_entries(source_data) if isinstance(source_data, dict) else source_data
        if not args.all_wordnet:
            entries = entries[:args.limit]
        result = build_pack(entries, args.out, args.lang, adapter, model_name=args.model, model_revision=args.model_revision)
    missing_definitions = sum(not entry["senses"] for entry in result["entries"])
    missing_ipa = sum(not any(item.get("ipa") for item in entry["pronunciations"]) for entry in result["entries"])
    print(f"Built {len(result['entries'])} entries at {args.out}; missing definitions: {missing_definitions}; missing IPA: {missing_ipa}")
    print("Cluster sample:")
    for cluster in result["clusters"][:10]:
        print(f"  {cluster['label']}")
    first = result["entries"][0]
    by_id = {entry["id"]: entry["lemma"] for entry in result["entries"]}
    print(f"Nearest-neighbor sample for {first['lemma']}: {', '.join(by_id[item] for item in result['neighbors'][first['id']][:5])}")


if __name__ == "__main__":
    main()