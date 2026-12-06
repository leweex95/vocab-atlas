from __future__ import annotations

from typing import Any, Protocol


class LanguageAdapter(Protocol):
    def normalize_entry(self, raw: dict[str, Any]) -> dict[str, Any]: ...

    def embedding_text(self, entry: dict[str, Any]) -> str: ...

    def pronunciation_variants(self, config: dict[str, Any]) -> list[dict[str, str]]: ...
