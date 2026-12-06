from __future__ import annotations

import argparse
import json
import secrets
from pathlib import Path
from urllib.parse import urlparse


def configure_local_vio(source: Path, destination: Path, pages_port: int = 5174) -> None:
    from dotenv import dotenv_values

    if not 1 <= pages_port <= 65535:
        raise ValueError("Invalid Pages port")
    if destination.exists():
        raise FileExistsError("Worker development secrets already exist; they were not changed")
    values = dotenv_values(source, interpolate=False)
    token = values.get("API_TOKEN") or values.get("VIO_API_KEY")
    base_url = values.get("VIO_BASE_URL")
    parsed = urlparse(base_url or "")
    local = parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    if (not token or not base_url or parsed.scheme not in {"https", "http"} or not parsed.netloc
            or (not local and parsed.scheme != "https") or parsed.username or parsed.password or parsed.query or parsed.fragment):
        raise ValueError("The source dotenv file must define API_TOKEN or VIO_API_KEY and a valid VIO_BASE_URL")
    origin = f"http://127.0.0.1:{pages_port}"
    configuration = {
        "PAGES_ORIGIN": origin,
        "PACKS_ORIGIN": origin,
        "PROVIDER_MODE": "vio",
        "VIO_AGENT": "VocabAtlas",
        "VIO_API_KEY": token,
        "VIO_BASE_URL": base_url,
        "DAILY_SELECTION_SECRET": secrets.token_urlsafe(32),
        "TRANSCRIPT_SIGNING_SECRET": secrets.token_urlsafe(32),
    }
    with destination.open("x", encoding="utf-8", newline="\n") as output:
        for key, value in configuration.items():
            output.write(f"{key}={json.dumps(value, ensure_ascii=True)}\n")


def main() -> None:
    parser = argparse.ArgumentParser(description="Configure local Worker VIO secrets without printing their values")
    parser.add_argument("--source-env", type=Path, required=True)
    parser.add_argument("--destination", type=Path, default=Path("worker/.dev.vars"))
    parser.add_argument("--pages-port", type=int, default=5174)
    args = parser.parse_args()
    try:
        configure_local_vio(args.source_env, args.destination, args.pages_port)
    except (OSError, ValueError) as error:
        parser.exit(1, f"Local configuration failed: {error}\n")
    print("Created ignored local Worker configuration; no provider request was made.")


if __name__ == "__main__":
    main()