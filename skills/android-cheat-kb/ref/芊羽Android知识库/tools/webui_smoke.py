"""Exercise the packaged WebUI page in a real local Chromium browser."""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

PACKAGE = Path(__file__).resolve().parents[1] / "样例" / "Root模块" / "产物" / "qianyu_lab_webui.zip"
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
}


def serve_assets(payloads):
    class LocalPage(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path not in payloads:
                self.send_error(404)
                return
            body, content_type = payloads[self.path]
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, pattern, *args):
            pass

    return ThreadingHTTPServer(("127.0.0.1", 0), LocalPage)


def test_page(browser, origin, width, color_scheme):
    page = browser.new_page(viewport={"width": width, "height": 600}, color_scheme=color_scheme)
    requested = []
    errors = []
    page.on("request", lambda request: requested.append(request.url))
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)

    def intercept(route):
        if route.request.url.startswith(origin + "/"):
            route.continue_()
        else:
            route.abort()

    page.route("**/*", intercept)
    page.goto(origin + "/", wait_until="load", timeout=8000)
    status = page.get_by_role("status")
    button = page.get_by_role("button", name="切换测试状态")
    expect(status).to_have_text("等待")
    page.keyboard.press("Tab")
    expect(button).to_be_focused()
    page.keyboard.press("Enter")
    expect(status).to_have_text("就绪")
    button.click()
    expect(status).to_have_text("等待")
    if errors or {url.removeprefix(origin) for url in requested} != set(ASSETS):
        raise AssertionError(f"Browser errors or unexpected requests: {errors}, {requested}")
    if page.evaluate("document.documentElement.scrollWidth") != width:
        raise AssertionError("Horizontal overflow")
    print(f"PASS {width}px {color_scheme}: 等待 -> 就绪 -> 等待, keyboard and click, 3 local requests, no errors")
    page.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", type=Path, help="Optional Chromium executable path")
    args = parser.parse_args()
    with ZipFile(PACKAGE) as archive:
        payloads = {url: (archive.read(f"webroot/{name}"), media) for url, (name, media) in ASSETS.items()}
    with serve_assets(payloads) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            origin = f"http://127.0.0.1:{server.server_port}"
            options = {"executable_path": str(args.browser.resolve(strict=True))} if args.browser else {}
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(headless=True, **options)
                print(f"Chromium {browser.version}")
                test_page(browser, origin, 820, "light")
                test_page(browser, origin, 320, "dark")
                browser.close()
        finally:
            server.shutdown()
            worker.join(timeout=5)


if __name__ == "__main__":
    main()
