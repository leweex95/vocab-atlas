from __future__ import annotations

import argparse
import contextlib
import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any, Callable


def ask_chatgpt(prompt: str) -> str:
    with open(os.devnull, "w", encoding="utf-8") as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
        from textgenhub import chatgpt

        return chatgpt.ask(prompt, headless=True, debug=False, timeout=120, max_trials=1, close=True)


def handler_for(token: str, ask: Callable[[str], str]) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, _format: str, *args: Any) -> None:
            return

        def do_POST(self) -> None:
            if self.path != "/v1/chat/completions":
                self.respond(404, {"error": "Not found"})
                return
            auth = self.headers.get("Authorization", "")
            if not hmac.compare_digest(auth.encode("utf-8"), f"Bearer {token}".encode("utf-8")):
                self.respond(401, {"error": "Unauthorized"})
                return
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if size < 1 or size > 200_000:
                    raise ValueError("Invalid request length")
                payload = json.loads(self.rfile.read(size))
                if not isinstance(payload, dict):
                    raise ValueError("Invalid request")
                messages = payload.get("messages")
                if not isinstance(messages, list) or not messages or len(messages) > 10:
                    raise ValueError("Invalid messages")
                if any(not isinstance(message, dict) or message.get("role") not in {"system", "user"}
                       or not isinstance(message.get("content"), str) for message in messages):
                    raise ValueError("Invalid message")
                prompt = "\n\n".join(f"{message['role'].upper()}:\n{message['content']}" for message in messages)
            except (ValueError, TypeError, json.JSONDecodeError):
                self.respond(400, {"error": "Invalid request"})
                return
            try:
                content = ask(prompt)
                if not isinstance(content, str) or not content.strip() or len(content) > 100_000:
                    raise ValueError("Invalid provider response")
                self.respond(200, {"choices": [{"message": {"content": content}}]})
            except Exception:
                self.respond(502, {"error": "TextGenHub unavailable"})

        def respond(self, status: int, payload: dict[str, Any]) -> None:
            content = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

    return Handler


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the private, loopback-only TextGenHub bridge")
    parser.add_argument("--port", type=int, default=8766)
    args = parser.parse_args()
    token = os.environ.get("TEXTGENHUB_BRIDGE_TOKEN", "")
    if len(token) < 32:
        parser.error("TEXTGENHUB_BRIDGE_TOKEN must contain at least 32 characters")
    with HTTPServer(("127.0.0.1", args.port), handler_for(token, ask_chatgpt)) as server:
        server.serve_forever()


if __name__ == "__main__":
    main()