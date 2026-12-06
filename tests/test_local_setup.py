from pathlib import Path

import pytest
from dotenv import dotenv_values

from vocab_atlas.local_setup import configure_local_vio


def test_local_vio_setup_preserves_source_and_never_overwrites(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    source = tmp_path / "source.env"
    source.write_text('API_TOKEN="synthetic-test-token"\nVIO_BASE_URL="https://vio.example/v1"\nVIO_AGENT="other"\n', encoding="utf-8")
    destination = tmp_path / ".dev.vars"
    configure_local_vio(source, destination)
    result = dotenv_values(destination, interpolate=False)
    assert result["VIO_API_KEY"] == "synthetic-test-token"
    assert result["VIO_AGENT"] == "VocabAtlas"
    assert result["PAGES_ORIGIN"] == "http://127.0.0.1:5174"
    assert len(result["DAILY_SELECTION_SECRET"] or "") >= 32
    assert "synthetic-test-token" not in capsys.readouterr().out
    with pytest.raises(FileExistsError):
        configure_local_vio(source, destination)
    assert dotenv_values(destination)["VIO_API_KEY"] == "synthetic-test-token"


def test_local_vio_setup_rejects_unencrypted_remote_endpoint(tmp_path: Path) -> None:
    source = tmp_path / "source.env"
    source.write_text('API_TOKEN="synthetic-test-token"\nVIO_BASE_URL="http://remote.example/v1"\n', encoding="utf-8")
    destination = tmp_path / ".dev.vars"
    with pytest.raises(ValueError):
        configure_local_vio(source, destination)
    assert not destination.exists()