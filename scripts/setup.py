from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import venv
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache"
WORDNET_URL = "https://wordnetcode.princeton.edu/3.0/WordNet-3.0.tar.gz"
WORDNET_SHA256 = "640db279c949a88f61f851dd54ebbb22d003f8b90b85267042ef85a3781d3a52"
CEFRJ_URL = "https://www.cefr-j.org/data/CEFRJ_wordlist_ver1.6.zip"
CEFRJ_SHA256 = "c837d2c00ab8954ed8db48e79afd8ef37099570295fec36950dbf9322303a37a"
KELLY_EN_URL = "https://ssharoff.github.io/kelly/en_m3.xls"
KELLY_EN_SHA256 = "582f8a1088df04e94defee24d80db7930e8f2b13054f8709a2a2dd188c1f4ac3"
OPENRUSSIAN_BASE = "https://raw.githubusercontent.com/Badestrand/russian-dictionary/master"
OPENRUSSIAN_HASHES = {
    "adjectives.csv": "89ab5d10dcd2f21f6b485de704aef372f32251468e3aa96f18b21e259f26b80a",
    "nouns.csv": "c388f9e6dde51932832be8d7e9afdbe9f0acee72fcf70677f0fe25ea61293c84",
    "others.csv": "9f22a16b17fc9a564298112168b667fced11aafb254ccebf5b7544fc37cdaa92",
    "verbs.csv": "8659de6799b949fb35f080b08088fb7d347ed300490954ebb380a31642646e1d",
}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def download(url: str, target: Path, expected_hash: str) -> None:
    if target.is_file() and sha256(target) == expected_hash:
        print(f"Using cached {target.relative_to(ROOT)}")
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(target.suffix + ".download")
    print(f"Downloading {url}")
    request = urllib.request.Request(url, headers={"User-Agent": "VocabAtlas local setup"})
    with urllib.request.urlopen(request, timeout=120) as response, temporary.open("wb") as output:
        shutil.copyfileobj(response, output)
    actual_hash = sha256(temporary)
    if actual_hash != expected_hash:
        temporary.unlink(missing_ok=True)
        raise RuntimeError(f"SHA-256 mismatch for {target.name}: {actual_hash}")
    temporary.replace(target)


def extract_wordnet(archive: Path, destination: Path) -> Path:
    dictionary = destination / "WordNet-3.0" / "dict"
    license_path = destination / "WordNet-3.0" / "LICENSE"
    if (dictionary / "data.noun").is_file() and license_path.is_file():
        return dictionary
    destination.mkdir(parents=True, exist_ok=True)
    root = destination.resolve()
    with tarfile.open(archive, "r:gz") as source:
        for member in source.getmembers():
            if member.name != "WordNet-3.0/LICENSE" and not member.name.startswith("WordNet-3.0/dict/"):
                continue
            if not member.isfile():
                continue
            target = destination / member.name
            if root not in target.resolve().parents:
                raise RuntimeError(f"Unsafe path in WordNet archive: {member.name}")
            target.parent.mkdir(parents=True, exist_ok=True)
            extracted = source.extractfile(member)
            if extracted is None:
                raise RuntimeError(f"Could not extract {member.name}")
            with extracted, target.open("wb") as output:
                shutil.copyfileobj(extracted, output)
    if not (dictionary / "data.noun").is_file() or not license_path.is_file():
        raise RuntimeError("WordNet archive is missing dictionary files or its license")
    return dictionary


def venv_python(directory: Path) -> Path:
    return directory / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def run(command: list[str], *, env: dict[str, str] | None = None) -> None:
    print("+", " ".join(command))
    subprocess.run(command, cwd=ROOT, env=env, check=True)


def install_python_dependencies(python: Path) -> None:
    requirements = ["-e", ".[build,cefr,test]"]
    try:
        run([str(python), "-m", "pip", "install", *requirements])
    except subprocess.CalledProcessError:
        uv = shutil.which("uv")
        if not uv:
            raise
        run([uv, "pip", "install", "--link-mode=copy", "--python", str(python), *requirements])


def copy_pack(source: Path, target: Path) -> None:
    target.mkdir(parents=True, exist_ok=True)
    for path in source.iterdir():
        if path.is_file():
            shutil.copy2(path, target / path.name)


def source_ids(pack_path: Path) -> set[str]:
    try:
        sources = json.loads((pack_path / "sources.json").read_text(encoding="utf-8"))
        return {source.get("id", "") for source in sources}
    except (OSError, json.JSONDecodeError, AttributeError):
        return set()


def english_pack_needs_build(pack_path: Path, limit: int, include_kelly: bool) -> bool:
    manifest_path = pack_path / "manifest.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return True
    installed_sources = source_ids(pack_path)
    return (
        manifest.get("entry_count") != limit
        or "cefr-j-v1.6" not in installed_sources
        or ("kelly-2013" in installed_sources) != include_kelly
    )


def russian_pack_needs_build(pack_path: Path, api_snapshot: Path) -> bool:
    try:
        sources = json.loads((pack_path / "sources.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return True
    source = next((item for item in sources if item.get("id") == "openrussian-api"), None)
    return source is None or source.get("archive_sha256") != sha256(api_snapshot)


def setup(args: argparse.Namespace, python: Path) -> None:
    install_python_dependencies(python)
    if not args.packs_only:
        npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
        if not npm:
            raise RuntimeError("Node.js and npm must be installed and available on PATH")
        vite_executable = ROOT / "pages" / "node_modules" / ".bin" / ("vite.cmd" if os.name == "nt" else "vite")
        if not vite_executable.is_file():
            run([npm, "ci", "--prefix", "pages"])
        else:
            print("Using existing Pages dependencies; npm ci is skipped.")

    if args.language in ("both", "en"):
        wordnet_archive = CACHE / "wordnet" / "WordNet-3.0.tar.gz"
        download(WORDNET_URL, wordnet_archive, WORDNET_SHA256)
        wordnet_dir = extract_wordnet(wordnet_archive, CACHE / "wordnet")

        cefr_dir = CACHE / "cefr"
        download(CEFRJ_URL, cefr_dir / "cefrj-wordlist-v1.6.zip", CEFRJ_SHA256)
        if args.include_kelly:
            download(KELLY_EN_URL, cefr_dir / "en_m3.xls", KELLY_EN_SHA256)

    if args.language in ("both", "ru"):
        forms_dir = CACHE / "russian" / "openrussian"
        for filename, expected_hash in OPENRUSSIAN_HASHES.items():
            download(f"{OPENRUSSIAN_BASE}/{filename}", forms_dir / filename, expected_hash)

    environment = os.environ.copy()
    environment["PYTHONPATH"] = str(ROOT / "src")
    environment.setdefault("HF_HOME", str(CACHE / "huggingface"))
    if args.language in ("both", "ru"):
        russian_api = CACHE / "russian" / "openrussian-api-10k.json"
        if args.rebuild or not russian_api.is_file():
            run([str(python), "-m", "vocab_atlas", "fetch-russian-source", "--out", str(russian_api), "--limit", str(args.russian_limit)], env=environment)
        elif json.loads(russian_api.read_text(encoding="utf-8")).get("slice") != f"rank 1-{args.russian_limit}":
            run([str(python), "-m", "vocab_atlas", "fetch-russian-source", "--out", str(russian_api), "--limit", str(args.russian_limit)], env=environment)
        else:
            print(f"Using cached {russian_api.relative_to(ROOT)}")

    if args.language in ("both", "en"):
        english_base = ROOT / "dist" / "packs" / "en-base"
        english_pack = ROOT / "dist" / "packs" / "en"
        installed_english = ROOT / "pages" / "public" / "packs" / "en"
        if args.rebuild or english_pack_needs_build(installed_english, args.english_limit, args.include_kelly):
            run([
                str(python), "-m", "vocab_atlas", "build", "--lang", "en", "--limit", str(args.english_limit),
                "--wordnet-dir", str(wordnet_dir), "--out", str(english_base),
            ], env=environment)
            cefr_command = [
                str(python), "-m", "vocab_atlas", "enrich-cefr", str(english_base), "--lang", "en",
                "--sources-dir", str(cefr_dir), "--out", str(english_pack),
            ]
            if not args.include_kelly:
                cefr_command.append("--cefrj-only")
            run(cefr_command, env=environment)
            copy_pack(english_pack, ROOT / "pages" / "public" / "packs" / "en")
        else:
            run([str(python), "-m", "vocab_atlas", "validate", "pages/public/packs/en"], env=environment)

    if args.language in ("both", "ru"):
        russian_pack = ROOT / "dist" / "packs" / "ru"
        installed_russian = ROOT / "pages" / "public" / "packs" / "ru"
        if args.rebuild or russian_pack_needs_build(installed_russian, russian_api):
            run([
                str(python), "-m", "vocab_atlas", "build", "--lang", "ru", "--limit", str(args.russian_limit),
                "--openrussian-api", str(russian_api), "--openrussian-forms-dir", str(forms_dir), "--out", str(russian_pack),
            ], env=environment)
            copy_pack(russian_pack, ROOT / "pages" / "public" / "packs" / "ru")
        else:
            run([str(python), "-m", "vocab_atlas", "validate", "pages/public/packs/ru"], env=environment)

    for language in ("en", "ru") if args.language == "both" else (args.language,):
        run([str(python), "-m", "vocab_atlas", "validate", f"pages/public/packs/{language}"], env=environment)
    if not args.packs_only:
        run([str(python), "-m", "pytest"], env=environment)
        run([npm, "--prefix", "pages", "test"])
        run([npm, "--prefix", "pages", "run", "build"])
        print("Setup complete. Start the app with: npm --prefix pages run dev")


def main() -> None:
    parser = argparse.ArgumentParser(description="Download sources and build Vocab Atlas locally; generated pack JSON stays out of Git.")
    parser.add_argument("--english-limit", type=int, default=10_000)
    parser.add_argument("--russian-limit", type=int, default=10_000)
    parser.add_argument("--language", choices=("both", "en", "ru"), default="both")
    parser.add_argument("--packs-only", action="store_true", help="generate and validate data without Node or frontend checks")
    parser.add_argument("--rebuild", action="store_true", help="rebuild packs even if validated local packs already exist")
    parser.add_argument("--include-kelly", action="store_true", help="include Kelly English CEFR labels; noncommercial CC BY-NC-SA terms apply")
    parser.add_argument("--_inside-venv", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.english_limit < 1 or args.russian_limit < 1:
        parser.error("pack limits must be positive")

    environment_dir = ROOT / ".venv"
    python = venv_python(environment_dir)
    if not args._inside_venv:
        if not python.is_file():
            print(f"Creating virtual environment at {environment_dir}")
            venv.create(environment_dir, with_pip=True)
        forwarded = ["--_inside-venv", "--language", args.language]
        if args.packs_only:
            forwarded.append("--packs-only")
        if args.rebuild:
            forwarded.append("--rebuild")
        if args.include_kelly:
            forwarded.append("--include-kelly")
        forwarded.extend(("--english-limit", str(args.english_limit), "--russian-limit", str(args.russian_limit)))
        subprocess.run([str(python), str(Path(__file__).resolve()), *forwarded], cwd=ROOT, check=True)
        return
    setup(args, python)


if __name__ == "__main__":
    main()