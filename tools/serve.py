#!/usr/bin/env python3
"""
Local web server for the Drilling NPT Dashboard.

  python3 tools/serve.py            -> http://localhost:8000
  python3 tools/serve.py 8080       -> http://localhost:8080

Binds to 127.0.0.1 only, so nothing is exposed to the network. Data responses
are sent no-cache so re-running prepare_dataset.py then hitting Refresh in the
dashboard picks up the new figures immediately.

Note: there is no authentication. This is a local analysis tool serving a local
file; do not bind it to a public interface or put it on a shared host without
putting an authenticating proxy in front of it first.
"""
import os
import socket
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOST = "127.0.0.1"


class Handler(SimpleHTTPRequestHandler):
    extensions_map = dict(SimpleHTTPRequestHandler.extensions_map)
    extensions_map.update({
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".json": "application/json",
        ".css": "text/css",
        ".csv": "text/csv",
        ".svg": "image/svg+xml",
        ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    })

    def end_headers(self):
        # Never cache the data or the app shell: a refresh must show new numbers.
        if self.path.startswith("/data/") or self.path in ("/", "/index.html"):
            self.send_header("Cache-Control", "no-store, must-revalidate")
            self.send_header("Pragma", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def log_message(self, fmt, *args):
        # Keep the console readable: only report problems.
        if args and str(args[1]).startswith(("4", "5")):
            sys.stderr.write("  %s %s\n" % (self.address_string(), fmt % args))


def free_port(start, tries=20):
    for p in range(start, start + tries):
        with socket.socket() as s:
            if s.connect_ex((HOST, p)) != 0:
                return p
    raise SystemExit(f"No free port in {start}-{start + tries}")


def main():
    want = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    port = free_port(want)

    missing = [f for f in ("index.html", "data/dataset.json") if not os.path.exists(os.path.join(ROOT, f))]
    if "data/dataset.json" in missing:
        print("data/dataset.json is missing — run: python3 tools/prepare_dataset.py\n")

    url = f"http://localhost:{port}/"
    if port != want:
        print(f"port {want} was busy, using {port}")
    print(f"Drilling NPT Dashboard  →  {url}")
    print(f"serving {ROOT}")
    print("bound to 127.0.0.1 (no external access, no authentication)")
    print("Ctrl+C to stop\n")

    httpd = ThreadingHTTPServer((HOST, port), partial(Handler, directory=ROOT))
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")
        httpd.server_close()


if __name__ == "__main__":
    main()
