from pathlib import Path

import pytest

from vocab_atlas.contracts import ContractError, validate_pack
from vocab_atlas.build import build_pack, fixture_entries
from vocab_atlas.languages.en import EnglishAdapter


ROOT = Path(__file__).parents[1]


@pytest.mark.parametrize("language", ["en", "qaa"])
def test_synthetic_packs_validate(language: str, tmp_path: Path) -> None:
    root = ROOT / "pages" / "public" / "packs" / language
    if language == "en":
        root = tmp_path / "en"
        build_pack(fixture_entries(100), root, language, EnglishAdapter(), fixture=True)
    pack = validate_pack(root)
    assert pack["manifest"]["language_id"] == language


def test_unsupported_pack_schema_is_rejected(tmp_path: Path) -> None:
    (tmp_path / "manifest.json").write_text('{"schema_version":99}', encoding="utf-8")
    with pytest.raises(ContractError, match="unsupported schema_version"):
        validate_pack(tmp_path)
