"""Reads the text on a photo of a receipt. Nothing is kept: a picture comes in, its lines of text go back.

POST /read with the picture (JPEG or PNG) as the body gives {"lines": [{"text", "x", "y", "h", "score"}]},
top to bottom. Only the tracker's app can reach this: it is on a network of its own with no way out.
"""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import cv2
import numpy as np

MAX_BYTES = 16 * 1024 * 1024
_engine = None
_lock = threading.Lock()


def read(data: bytes):
    global _engine
    picture = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if picture is None:
        return None
    longest = max(picture.shape[:2])
    if longest > 2000:
        scale = 2000 / longest
        picture = cv2.resize(picture, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    # One picture at a time: the models are loaded on first use and are not made for several threads.
    with _lock:
        if _engine is None:
            from rapidocr_onnxruntime import RapidOCR
            _engine = RapidOCR()
        result, _ = _engine(picture)
    lines = []
    for box, text, score in result or []:
        xs = [p[0] for p in box]
        ys = [p[1] for p in box]
        lines.append({"text": text, "x": round(min(xs)), "y": round((min(ys) + max(ys)) / 2), "h": round(max(ys) - min(ys)), "score": round(float(score), 3)})
    lines.sort(key=lambda l: (l["y"], l["x"]))
    return lines


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self._send(200, {"ok": True}) if self.path == "/health" else self._send(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/read":
            return self._send(404, {"error": "not found"})
        size = int(self.headers.get("content-length") or 0)
        if size <= 0 or size > MAX_BYTES:
            return self._send(413, {"error": "too large"})
        try:
            lines = read(self.rfile.read(size))
        except Exception:
            return self._send(500, {"error": "could not read"})
        if lines is None:
            return self._send(400, {"error": "not a picture"})
        self._send(200, {"lines": lines})

    def log_message(self, *_):  # no access log: nothing about a receipt is written down here
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
