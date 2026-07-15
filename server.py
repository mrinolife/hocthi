#!/usr/bin/env python3
"""Hoc Thi — bilingual VI/EN US citizenship exam study PWA. Python 3 stdlib only.

Pure static app (all study data ships in JSON files, progress in localStorage).
Serves its own directory + /healthz. Binds 127.0.0.1 by default; HOST=0.0.0.0
to reach it from the phone over Tailscale.
"""
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8808"))

# Public-facing (Tailscale Funnel): only ever serve the app's actual static
# assets, never source/log/config files that happen to sit in this directory.
ALLOWED_EXT = {".html", ".css", ".js", ".json", ".png", ".webmanifest", ".ico"}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def send_head(self):
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        if path not in ("/", ""):
            name = os.path.basename(path)
            _, ext = os.path.splitext(name)
            if name.startswith(".") or ext.lower() not in ALLOWED_EXT:
                self.send_error(404, "Not Found")
                return None
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")  # always revalidate; sw handles offline
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; style-src 'self' 'unsafe-inline'; "
            "script-src 'self'; img-src 'self' data:; connect-src 'self'",
        )
        super().end_headers()

    def do_GET(self):
        if self.path == "/healthz":
            body = b'{"ok": true, "app": "hocthi"}'
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def log_message(self, fmt, *args):
        pass  # quiet


if __name__ == "__main__":
    print(f"hocthi listening on http://{HOST}:{PORT}")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
