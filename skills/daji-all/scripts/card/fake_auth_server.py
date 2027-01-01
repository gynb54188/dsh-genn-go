#!/usr/bin/env python3
"""fake_auth_server.py — 卡密验证假服务器

用法:
  # 最简：HTTP 8080，回 {"code":1,"msg":"ok"}
  python3 fake_auth_server.py --port 8080

  # HTTPS 443（需要 root 才能绑 <1024）+ 自签证书
  python3 fake_auth_server.py --port 443 --cert /tmp/full.pem \
      --response-json '{"code":1,"msg":"ok","token":"deadbeef","use_time":99999999}'

  # 回固定文本（有的客户端不吃 JSON）
  python3 fake_auth_server.py --port 443 --cert /tmp/full.pem --response-text "1"

  # 把每个请求体存盘（还原协议用）
  python3 fake_auth_server.py --port 443 --cert /tmp/full.pem --log /tmp/auth.log --save-body /tmp/bodies

生成自签证书:
  openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 3650 \
      -subj "/CN=example.com"
  cat cert.pem key.pem > /tmp/full.pem
"""
import argparse, json, os, ssl, sys, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CFG = None


def now():
    return datetime.datetime.now().strftime("%H:%M:%S")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _log(self, method, body):
        line = f"[{now()}] {method} {self.path} from {self.client_address[0]} len={len(body)}"
        print(line, flush=True)
        if CFG.log:
            with open(CFG.log, "a", encoding="utf-8") as f:
                f.write(line + "\n")
                if body:
                    shown = body[:4000]
                    if isinstance(shown, bytes):
                        shown = shown.decode("utf-8", "replace")
                    f.write("  BODY: " + shown + "\n")
        if CFG.save_body and body:
            os.makedirs(CFG.save_body, exist_ok=True)
            fn = os.path.join(CFG.save_body,
                              datetime.datetime.now().strftime("%Y%m%d_%H%M%S_%f") + ".txt")
            with open(fn, "wb") as f:
                f.write(body if isinstance(body, bytes) else body.encode())

    def _reply(self, body=b""):
        self._log(self.command, body)
        payload = CFG.response_json.encode() if CFG.response_json else CFG.response_text.encode()
        self.send_response(CFG.status)
        self.send_header("Content-Type", "application/json" if CFG.response_json else "text/plain")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Connection", "keep-alive")
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        self._reply()

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n) if n else b""
        self._reply(body)

    def do_PUT(self):
        self.do_POST()

    def do_HEAD(self):
        self.send_response(CFG.status)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def log_message(self, *a):
        pass  # 用自定义日志


def main():
    global CFG
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--cert", help="PEM（证书+私钥合一）")
    ap.add_argument("--response-json")
    ap.add_argument("--response-text", default="ok")
    ap.add_argument("--status", type=int, default=200)
    ap.add_argument("--log", default="/tmp/fake_auth.log")
    ap.add_argument("--save-body")
    CFG = ap.parse_args()

    if CFG.response_json:
        try:
            json.loads(CFG.response_json)
        except Exception as e:
            sys.exit(f"[!] --response-json 不是合法 JSON: {e}")

    srv = ThreadingHTTPServer((CFG.host, CFG.port), Handler)
    if CFG.cert:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(CFG.cert)
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
        print(f"[+] HTTPS 监听 {CFG.host}:{CFG.port}")
    else:
        print(f"[+] HTTP 监听 {CFG.host}:{CFG.port}")
    print(f"[+] 返回: {(CFG.response_json or CFG.response_text)[:120]}")
    print(f"[+] 日志: {CFG.log}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n[!] 退出")


if __name__ == "__main__":
    main()
