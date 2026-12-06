from pathlib import Path

import pytest

from vocab_atlas.contracts import ContractError, validate_pack


ROOT = Path(__file__).parents[1]


@pytest.mark.parametrize("language", ["en", "qaa"])
def test_synthetic_packs_validate(language: str) -> None:
    pack = validate_pack(ROOT / "pages" / "public" / "packs" / language)
    assert pack["manifest"]["language_id"] == language


def test_unsupported_pack_schema_is_rejected(tmp_path: Path) -> None:
    (tmp_path / "manifest.json").write_text('{"schema_version":99}', encoding="utf-8")
    with pytest.raises(ContractError, match="unsupported schema_version"):
        validate_pack(tmp_path)
