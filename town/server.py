"""Shows a run in the browser. Only this computer can reach it.

It hands out the files in view/ and the run's log, and nothing else. The view
asks for new log lines about once a second.
"""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

VIEW = Path(__file__).parent.parent / "view"
MAX_LINES = 5000  # per answer, so that a long run arrives in pieces


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}

    def __init__(self, *args, log, **kwargs):
        self.log = log
        super().__init__(*args, directory=str(VIEW), **kwargs)

    def do_GET(self):
        url = urlparse(self.path)
        if url.path != "/log":
            return super().do_GET()
        try:
            index = max(0, int(parse_qs(url.query).get("from", ["0"])[0]))
        except ValueError:
            return self.send_error(400, "from must be a number")
        lines = self.log.since(index)[:MAX_LINES]
        body = f'{{"next": {index + len(lines)}, "records": [{",".join(lines)}]}}'.encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")  # edits to view/ show on reload
        super().end_headers()

    def log_message(self, *args):
        pass


def make_server(log, port):
    return ThreadingHTTPServer(("127.0.0.1", port), partial(Handler, log=log))
