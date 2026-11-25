# The spike's test server: 127.0.0.1 only. /mail is "the new message", /ping a heartbeat,
# /next the next track. Every request is logged with a wall clock (ms), so the host can
# tell when the page really reached the network.
import json, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LOG = open(sys.argv[2], "a", buffering=1)
count = 0

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        global count
        count += 1
        path = self.path.split("?")[0]
        LOG.write(json.dumps({"wall": round(time.time() * 1000), "path": self.path,
                              "origin": self.headers.get("Origin"), "ua": (self.headers.get("User-Agent") or "")[:40]}) + "\n")
        if path == "/mail":
            body = {"subject": "Message %d" % count, "n": count}
        elif path == "/next":
            body = {"src": "short2.wav" if count % 2 else "short.wav"}
        else:
            body = {"wall": round(time.time() * 1000)}
        data = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
