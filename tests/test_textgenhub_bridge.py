import json
import threading
from http.server import HTTPServer
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

from vocab_atlas.textgenhub_bridge import handler_for


def test_bridge_authenticates_and_formats_chat_without_calling_a_provider() -> None:
    calls: list[str] = []

    def fake(prompt: str) -> str:
        calls.append(prompt)
        return '{"question":"What changed?"}'

    token = "test-token-with-at-least-thirty-two-characters"
    server = HTTPServer(("127.0.0.1", 0), handler_for(token, fake))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    url = f"http://127.0.0.1:{server.server_port}/v1/chat/completions"
    body = json.dumps({"messages": [{"role": "system", "content": "Test only"}, {"role": "user", "content": "Synthetic question"}]}).encode()
    try:
        with pytest.raises(HTTPError) as denied:
            urlopen(Request(url, data=body, headers={"Authorization": "Bearer wrong"}), timeout=3)
        assert denied.value.code == 401
        assert calls == []
        with urlopen(Request(url, data=body, headers={"Authorization": f"Bearer {token}"}), timeout=3) as response:
            result = json.load(response)
        assert result["choices"][0]["message"]["content"] == '{"question":"What changed?"}'
        assert calls == ["SYSTEM:\nTest only\n\nUSER:\nSynthetic question"]
        with pytest.raises(HTTPError) as malformed:
            urlopen(Request(url, data=b"[]", headers={"Authorization": f"Bearer {token}"}), timeout=3)
        assert malformed.value.code == 400
    finally:
        server.shutdown()
        thread.join(timeout=3)
        server.server_close()