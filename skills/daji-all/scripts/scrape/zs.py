#!/usr/bin/env python3
"""
zs.py — daji 抓取引擎统一命令行（基于 Scrapling 0.5.x 的封装层）

设计目标：把 Scrapling 五种抓取通道、选择器引擎、爬虫调度、断点续爬、导出能力，
收敛成一条命令就能用的形式。所有子命令共用同一套抓取内核，只有「输出形态」不同。

子命令：
  fetch    抓单个页面（HTML/正文/Markdown/任意 CSS 片段）
  scrape   列表页结构化提取 → CSV / JSON / JSONL（支持翻页）
  crawl    整站爬取（并发 + 限速 + 断点续爬 + 失败重试）→ CSV / JSON / JSONL
  site2md  整站转 Markdown（RAG/LLM 语料）
  probe    探测目标站点：能不能直连、要不要浏览器、有没有盾
  selftest 环境自检（各通道各打一发真站）

通用约定：
  - 数据写 stdout 或 --out 文件，日志一律走 stderr，方便管道
  - 失败退出码非 0，并在 stderr 给出可执行的下一步建议
  - 不依赖 scrapling 以外的第三方包
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
import os
import sys
import time
from pathlib import Path
from urllib.parse import urljoin, urlparse

# ----------------------------------------------------------------------------
# 启动前置：浏览器路径 & 日志
# ----------------------------------------------------------------------------

CHROME_CANDIDATES = (
    "/usr/local/bin/chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/opt/google/chrome/chrome",
    "/snap/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
)

SHIELD_MARKERS = (
    "just a moment",
    "cf-challenge",
    "cf_chl_opt",
    "attention required",
    "enable javascript and cookies",
    "checking your browser",
    "ddos-guard",
    "请开启javascript",
    "验证您是否为真人",
    "人机验证",
)


def ensure_browser_path() -> str | None:
    """给 StealthyFetcher/StealthySession 找可用的 Chromium。

    Scrapling 只在环境变量 SCRAPLING_EXECUTABLE_PATH 存在时覆盖浏览器路径，
    这里先探测一次，避免用户必须先 patchright install 才能用隐身通道。
    """
    current = os.environ.get("SCRAPLING_EXECUTABLE_PATH")
    if current and Path(current).exists():
        return current
    for candidate in CHROME_CANDIDATES:
        if Path(candidate).exists():
            os.environ["SCRAPLING_EXECUTABLE_PATH"] = candidate
            return candidate
    return None


def setup_logging(verbose: bool) -> None:
    level = logging.INFO if verbose else logging.WARNING
    logging.basicConfig(level=level, stream=sys.stderr, format="[%(levelname)s] %(message)s")
    sc = logging.getLogger("scrapling")
    sc.setLevel(level)
    sc.propagate = False  # 它自带 handler，不关掉会一行日志打两遍


def fail(msg: str, hint: str = "", code: int = 1) -> None:
    print(f"错误：{msg}", file=sys.stderr)
    if hint:
        print(f"建议：{hint}", file=sys.stderr)
    raise SystemExit(code)


# ----------------------------------------------------------------------------
# 抓取内核：三条通道 + 自动升级
# ----------------------------------------------------------------------------


def looks_blocked(resp, item_selector: str | None = None) -> tuple[bool, str]:
    """判断这次响应是否等于没拿到内容，需要升级到浏览器通道。"""
    try:
        body = resp.body.decode("utf-8", "ignore") if isinstance(resp.body, bytes) else str(resp.body)
    except Exception:
        body = ""
    low = body[:20000].lower()

    if resp.status in (401, 403, 405, 429, 503):
        return True, f"HTTP {resp.status}"
    for marker in SHIELD_MARKERS:
        if marker in low:
            return True, f"盾页特征「{marker}」"
    if len(body) < 600:
        return True, f"响应过短（{len(body)} 字节）"
    if item_selector:
        try:
            if len(resp.css(item_selector)) == 0:
                return True, f"选择器 {item_selector} 匹配 0 条（多半是 JS 渲染）"
        except Exception:
            pass
    return False, ""


def http_fetch(url: str, opts: argparse.Namespace):
    from scrapling.fetchers import Fetcher

    kwargs: dict = {
        "timeout": opts.timeout,
        "retries": opts.retries,
        "stealthy_headers": True,
        "impersonate": opts.impersonate or "chrome",
        "follow_redirects": True,
    }
    if opts.proxy:
        kwargs["proxy"] = opts.proxy
    if opts.headers:
        kwargs["headers"] = json.loads(opts.headers)
    cookies = load_cookies(opts.cookies)
    if cookies:
        kwargs["cookies"] = cookies

    resp = Fetcher.get(url, **kwargs)
    save_cookies(getattr(opts, "save_cookies", None), resp)
    return resp


def stealth_fetch(url: str, opts: argparse.Namespace):
    ensure_browser_path()
    from scrapling.fetchers import StealthyFetcher

    timeout_ms = opts.timeout * 1000 if opts.timeout < 1000 else opts.timeout
    kwargs: dict = {
        "headless": not getattr(opts, "show_browser", False),
        "timeout": max(timeout_ms, 30000),
        "network_idle": True,
        "load_dom": True,
        "retries": opts.retries,
        "retry_delay": 2,
    }
    if getattr(opts, "solve_cloudflare", False):
        kwargs["solve_cloudflare"] = True
    if opts.proxy:
        kwargs["proxy"] = opts.proxy
    if getattr(opts, "wait_ms", 0):
        kwargs["wait"] = opts.wait_ms / 1000
    if getattr(opts, "wait_selector", None):
        kwargs["wait_selector"] = opts.wait_selector
        kwargs["wait_selector_state"] = "visible"
    if getattr(opts, "locale", None):
        kwargs["locale"] = opts.locale
    if opts.headers:
        kwargs["extra_headers"] = json.loads(opts.headers)
    cookies = load_cookies(opts.cookies)
    if cookies:
        kwargs["cookies"] = [
            {"name": k, "value": v, "domain": urlparse(url).hostname, "path": "/"} for k, v in cookies.items()
        ]
    if getattr(opts, "block_images", False):
        kwargs["disable_resources"] = True

    resp = StealthyFetcher.fetch(url, **kwargs)
    save_cookies(getattr(opts, "save_cookies", None), resp)
    return resp


def smart_fetch(url: str, opts: argparse.Namespace, item_selector: str | None = None):
    """mode=auto：先用 HTTP 指纹通道，被盾/空白/选择器打空再升级浏览器。"""
    mode = getattr(opts, "mode", "auto")
    if mode == "http":
        return http_fetch(url, opts), "http"
    if mode == "stealth":
        return stealth_fetch(url, opts), "stealth"

    try:
        resp = http_fetch(url, opts)
    except Exception as exc:
        logging.getLogger("zs").warning("HTTP 通道失败（%s），升级浏览器通道", exc)
        return stealth_fetch(url, opts), "stealth"

    blocked, why = looks_blocked(resp, item_selector)
    if not blocked:
        return resp, "http"

    logging.getLogger("zs").warning("HTTP 通道不够用（%s），升级浏览器通道", why)
    try:
        resp2 = stealth_fetch(url, opts)
    except Exception as exc:
        logging.getLogger("zs").warning("浏览器通道也失败：%s，回退 HTTP 结果", exc)
        return resp, "http"
    return resp2, "stealth"


def load_cookies(path: str | None) -> dict:
    if not path:
        return {}
    p = Path(path)
    if not p.exists():
        return {}
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return {str(k): str(v) for k, v in data.items()}
        if isinstance(data, list):  # playwright / 浏览器插件导出格式
            return {item["name"]: item["value"] for item in data if "name" in item}
    except Exception as exc:
        logging.getLogger("zs").warning("cookies 文件解析失败：%s", exc)
    return {}


def save_cookies(path: str | None, resp) -> None:
    if not path:
        return
    try:
        cookies = resp.cookies
        if isinstance(cookies, dict):
            data = dict(cookies)
        else:
            data = {c.get("name"): c.get("value") for c in cookies if isinstance(c, dict) and c.get("name")}
        if data:
            Path(path).write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception as exc:
        logging.getLogger("zs").warning("cookies 保存失败：%s", exc)


# ----------------------------------------------------------------------------
# 字段提取
# ----------------------------------------------------------------------------


def parse_field_spec(spec: str) -> tuple[str, str, bool, str]:
    """解析 --field 参数。

    四种写法：
        标题=.title::text            取第一条文本
        标签=.tag::text[]            取全部，用 " | " 拼起来
        链接=a::attr(href)           取属性
        正文=.content|html           取内部 HTML
    """
    if "=" not in spec:
        raise ValueError(f"字段格式应为 名称=选择器，收到：{spec}")
    name, selector = spec.split("=", 1)
    name, selector = name.strip(), selector.strip()

    multi = name.endswith("[]")
    if multi:
        name = name[:-2]
    # 也允许把 [] 写在选择器末尾（标签=.tags a::text[]），先剥掉再交给 CSS 解析
    if selector.endswith("[]"):
        selector, multi = selector[:-2].rstrip(), True

    mode = "auto"
    if selector.endswith("|html"):
        selector, mode = selector[: -len("|html")], "html"
    elif selector.endswith("|text"):
        selector, mode = selector[: -len("|text")], "text"

    if not name or not selector:
        raise ValueError(f"字段格式不完整：{spec}")
    return name, selector, multi, mode


def element_string(el, mode: str = "auto") -> str:
    """把一个匹配节点变成字符串。

    这里有个必须记住的坑：Scrapling 的 `get()` 对「元素节点」返回的是**外层 HTML**，
    只有 `::text` / `::attr()` 这类伪元素命中的才是纯值。所以：
        - 文本节点 / 属性节点 → 直接取值
        - 普通元素           → 用 get_all_text 取纯文本
    """
    if mode == "html":
        try:
            return str(el.html_content).strip()
        except Exception:
            return str(el).strip()

    root = getattr(el, "_root", None)
    if isinstance(root, str):  # ::text / ::attr() 命中的是字符串节点
        return root.strip()
    try:
        return str(el.get_all_text(separator=" ", strip=True)).strip()
    except Exception:
        try:
            return str(el.get()).strip()
        except Exception:
            return str(el).strip()


def extract_one(node, selector: str, mode: str) -> str:
    found = node.css(selector)
    if not found:
        return ""
    return element_string(found[0], mode)


def extract_row(node, fields: list[tuple[str, str, bool, str]]) -> dict:
    row = {}
    for name, selector, multi, mode in fields:
        if not multi:
            row[name] = extract_one(node, selector, mode)
            continue
        try:
            found = node.css(selector)
            row[name] = " | ".join(v for v in (element_string(el, mode) for el in found) if v)
        except Exception:
            row[name] = ""
    return row


def dedupe_rows(rows: list[dict], key: str | None) -> list[dict]:
    if not key:
        return rows
    seen, out = set(), []
    for row in rows:
        value = row.get(key, "")
        if value in seen:
            continue
        seen.add(value)
        out.append(row)
    return out


# ----------------------------------------------------------------------------
# 输出
# ----------------------------------------------------------------------------


def write_rows(rows: list[dict], out: str | None, fmt_hint: str | None = None) -> None:
    if not rows:
        print("没有匹配到任何数据。检查 --item / --field 选择器是否正确。", file=sys.stderr)

    fields: list[str] = []
    for row in rows:
        for k in row:
            if k not in fields:
                fields.append(k)

    target = Path(out) if out else None
    fmt = (fmt_hint or (target.suffix.lstrip(".") if target else "json")).lower()

    if fmt == "csv":
        handle = open(target, "w", newline="", encoding="utf-8-sig") if target else sys.stdout
        try:
            writer = csv.DictWriter(handle, fieldnames=fields, extrasaction="ignore")
            writer.writeheader()
            writer.writerows(rows)
        finally:
            if target:
                handle.close()
    elif fmt in ("jsonl", "ndjson"):
        text = "\n".join(json.dumps(r, ensure_ascii=False) for r in rows)
        target.write_text(text + "\n", encoding="utf-8") if target else print(text)
    else:
        text = json.dumps(rows, ensure_ascii=False, indent=2)
        target.write_text(text, encoding="utf-8") if target else print(text)

    if target:
        print(f"已写入 {len(rows)} 条 → {target}", file=sys.stderr)


def write_text(text: str, out: str | None, limit: int = 20000) -> None:
    if out:
        Path(out).write_text(text, encoding="utf-8")
        print(f"已写入 {len(text)} 字符 → {out}", file=sys.stderr)
    else:
        if len(text) > limit:
            sys.stdout.write(text[:limit])
            print(f"\n...[已截断，共 {len(text)} 字符；完整内容用 --out 落文件]", file=sys.stderr)
        else:
            sys.stdout.write(text)
        sys.stdout.write("\n")


# ----------------------------------------------------------------------------
# 子命令
# ----------------------------------------------------------------------------


def build_common(p: argparse.ArgumentParser) -> None:
    p.add_argument("--mode", choices=["auto", "http", "stealth"], default="auto",
                   help="auto=先 HTTP 指纹通道，被盾/空白再自动升级浏览器（默认）")
    p.add_argument("--timeout", type=int, default=30, help="超时秒数（默认 30）")
    p.add_argument("--retries", type=int, default=2, help="失败重试次数（默认 2）")
    p.add_argument("--proxy", help="代理，如 http://user:pass@host:port")
    p.add_argument("--headers", help='额外请求头，JSON 字符串，如 \'{"Referer":"https://x.com"}\'')
    p.add_argument("--cookies", help="cookies JSON 文件（读）")
    p.add_argument("--save-cookies", dest="save_cookies", help="抓完把 cookies 写回该文件")
    p.add_argument("--impersonate", default="chrome", help="TLS 指纹，chrome/firefox 等，默认 chrome")
    p.add_argument("-v", "--verbose", action="store_true")


def build_browser_opts(p: argparse.ArgumentParser) -> None:
    p.add_argument("--solve-cloudflare", dest="solve_cloudflare", action="store_true",
                   help="尝试自动过 Cloudflare 盾")
    p.add_argument("--wait-ms", dest="wait_ms", type=int, default=0, help="进页面后再等多少毫秒")
    p.add_argument("--wait-selector", dest="wait_selector", help="等某个元素出现再抓")
    p.add_argument("--locale", help="浏览器语言，如 zh-CN")
    p.add_argument("--show-browser", dest="show_browser", action="store_true", help="非 headless（本机调试）")
    p.add_argument("--block-images", dest="block_images", action="store_true", help="屏蔽图片/字体加速")


def cmd_fetch(args: argparse.Namespace) -> None:
    resp, channel = smart_fetch(args.url, args, item_selector=args.css)
    print(f"[通道] {channel}  [状态] {resp.status}  [大小] {len(resp.body)}B", file=sys.stderr)

    if args.extract == "html":
        write_text(str(resp.html_content), args.out)
    elif args.extract == "text":
        if args.css:
            text = "\n".join(element_string(x) for x in resp.css(args.css))
        else:
            text = str(resp.get_all_text(strip=True))
        write_text(text, args.out)
    elif args.extract == "markdown":
        write_text(resp.markdown(args.css, main_content_only=not args.css), args.out)
    elif args.extract == "json":
        try:
            write_text(json.dumps(resp.json(), ensure_ascii=False, indent=2), args.out)
        except Exception as exc:
            fail(f"返回内容不是合法 JSON：{exc}", "去掉 --extract json，或改 --extract html 看原文")
    else:
        if args.css:
            text = "\n".join(element_string(x) for x in resp.css(args.css))
        else:
            text = str(resp.html_content)
        write_text(text, args.out)

    if args.links:
        hrefs = []
        for href in resp.css("a::attr(href)").getall():
            if href and not str(href).startswith(("javascript:", "#", "mailto:")):
                hrefs.append(urljoin(resp.url, str(href).strip()))
        write_text("\n".join(dict.fromkeys(hrefs)), args.out_links or None)
    if args.title:
        print(str(resp.css("title::text").get() or "").strip())


def cmd_scrape(args: argparse.Namespace) -> None:
    fields = [parse_field_spec(f) for f in args.field]
    if not fields:
        fail("至少要给一个 --field", '例如 --field "标题=.title::text" --field "链接=a::attr(href)"')

    rows: list[dict] = []
    url = args.url
    visited: set[str] = set()
    page_no = 0

    while url and url not in visited:
        if args.max_pages and page_no >= args.max_pages:
            break
        if args.limit and len(rows) >= args.limit:
            break
        visited.add(url)
        page_no += 1

        resp, channel = smart_fetch(url, args, item_selector=args.item)
        items = resp.css(args.item)
        print(f"[第 {page_no} 页] {channel} 状态 {resp.status} 命中 {len(items)} 条 → {url}", file=sys.stderr)

        for node in items:
            rows.append(extract_row(node, fields))
            if args.limit and len(rows) >= args.limit:
                break

        if not args.next_selector:
            break
        nxt = extract_one(resp, args.next_selector, "auto")
        if not nxt:
            break
        url = urljoin(resp.url, nxt)
        time.sleep(args.delay)

    rows = dedupe_rows(rows, args.dedup)
    write_rows(rows, args.out)
    print(f"共 {len(rows)} 条，{page_no} 页", file=sys.stderr)


def cmd_crawl(args: argparse.Namespace) -> None:
    from scrapling.fetchers import FetcherSession
    from scrapling.spiders import Spider
    from scrapling.spiders.links import LinkExtractor

    fields = [parse_field_spec(f) for f in args.field]
    host = urlparse(args.url).hostname or ""
    allowed = {host} if not args.any_domain else set()
    if args.allow_hosts:
        allowed = {h.strip() for h in args.allow_hosts.split(",") if h.strip()}

    class GenericSpider(Spider):
        name = "zs-crawl"
        start_urls = [args.url]
        allowed_domains = allowed
        concurrent_requests = args.concurrency
        download_delay = args.delay
        autothrottle_enabled = not args.no_autothrottle
        logging_level = logging.INFO if args.verbose else logging.WARNING
        robots_txt_obey = args.obey_robots

        def __init__(self) -> None:
            super().__init__(crawldir=args.crawldir, interval=args.checkpoint_interval)
            self.count = 0

        def configure_sessions(self, manager) -> None:
            if args.mode == "stealth":
                from scrapling.fetchers import AsyncStealthySession

                ensure_browser_path()
                kwargs = {
                    "headless": True,
                    "network_idle": True,
                    "timeout": max(args.timeout * 1000, 30000),
                    "retries": args.retries,
                    "retry_delay": 2,
                }
                if args.proxy:
                    kwargs["proxy"] = args.proxy
                if args.solve_cloudflare:
                    kwargs["solve_cloudflare"] = True
                if args.block_images:
                    kwargs["disable_resources"] = True
                manager.add("default", AsyncStealthySession(**kwargs))
                return

            kwargs = {
                "impersonate": args.impersonate or "chrome",
                "stealthy_headers": True,
                "timeout": args.timeout,
                "retries": args.retries,
            }
            if args.proxy:
                kwargs["proxy"] = args.proxy
            manager.add("default", FetcherSession(**kwargs))

        async def parse(self, response):
            if args.max_pages and self.count >= args.max_pages:
                return
            self.count += 1

            if args.to_markdown:
                yield {
                    "url": response.url,
                    "title": str(response.css("title::text").get() or "").strip(),
                    "markdown": response.markdown(args.css, main_content_only=not args.css),
                }
            else:
                for node in response.css(args.item):
                    yield extract_row(node, fields)

            extractor = LinkExtractor(
                allow=args.allow or (),
                deny=args.deny or (),
                allow_domains=allowed,
                restrict_css=args.follow or (),
            )
            for link in extractor.extract(response):
                yield response.follow(link, callback=self.parse)

    if not args.to_markdown and not fields:
        fail("抽取模式至少要给一个 --field", "或者加 --to-markdown 只转正文")

    spider = GenericSpider()
    t0 = time.time()
    result = spider.start()
    stats = result.stats.to_dict() if hasattr(result.stats, "to_dict") else {}
    print(f"[爬完] {len(result.items)} 条 / {stats} / {time.time() - t0:.1f}s", file=sys.stderr)
    if result.paused:
        print(f"[暂停] 断点已存到 {args.crawldir}，重跑同一条命令会从断点继续", file=sys.stderr)

    rows = list(result.items)
    if not rows:
        print("没有抓到任何数据。检查 --item/--field/--follow 选择器。", file=sys.stderr)
        return
    write_rows(rows, args.out)


def cmd_site2md(args: argparse.Namespace) -> None:
    from scrapling.spiders.templates import SiteToMarkdownSpider

    class MarkdownSpider(SiteToMarkdownSpider):
        name = "zs-site2md"          # 基类要求实例必须有 name
        start_urls = [args.url]
        allowed_domains = {urlparse(args.url).hostname or ""}   # 基类在 __init__ 里就会校验

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    spider = MarkdownSpider(crawldir=args.crawldir, interval=args.checkpoint_interval)
    spider.output_dir = str(out_dir)
    spider.max_pages = args.max_pages
    spider.css_selector = args.css
    spider.main_content_only = not args.css
    spider.concurrent_requests = args.concurrency
    spider.download_delay = args.delay

    result = spider.start()
    print(f"[完成] {len(result.items)} 个页面 → {out_dir}", file=sys.stderr)
    if args.out:
        rows = [{"url": i["url"], "title": i["title"]} for i in result.items]
        write_rows(rows, args.out)


def cmd_probe(args: argparse.Namespace) -> None:
    report: dict = {"url": args.url, "checks": []}

    t0 = time.time()
    try:
        resp = http_fetch(args.url, args)
        blocked, why = looks_blocked(resp, args.css)
        report["checks"].append({
            "channel": "http", "ok": not blocked, "status": resp.status,
            "bytes": len(resp.body), "ms": int((time.time() - t0) * 1000), "note": why or "可直接抓",
        })
    except Exception as exc:
        report["checks"].append({"channel": "http", "ok": False, "error": str(exc),
                                 "ms": int((time.time() - t0) * 1000)})

    t0 = time.time()
    try:
        resp2 = stealth_fetch(args.url, args)
        blocked2, why2 = looks_blocked(resp2, args.css)
        report["checks"].append({
            "channel": "stealth", "ok": not blocked2, "status": resp2.status,
            "bytes": len(resp2.body), "ms": int((time.time() - t0) * 1000),
            "note": why2 or "浏览器通道可拿内容",
        })
    except Exception as exc:
        report["checks"].append({"channel": "stealth", "ok": False, "error": str(exc),
                                 "ms": int((time.time() - t0) * 1000)})

    http_ok = report["checks"][0].get("ok")
    stealth_ok = report["checks"][1].get("ok")
    report["verdict"] = "http" if http_ok else ("stealth" if stealth_ok else "blocked")
    report["suggest"] = {
        "http": "直连够用：scrape/crawl --mode http 最省资源",
        "stealth": "需要浏览器渲染或被盾：用 --mode stealth，必要时加 --solve-cloudflare",
        "blocked": "两条通道都拿不到：试 --proxy 换出口 / --solve-cloudflare / 看是否要登录",
    }[report["verdict"]]

    text = json.dumps(report, ensure_ascii=False, indent=2)
    if args.out:
        Path(args.out).write_text(text, encoding="utf-8")
        print(f"已写入 → {args.out}", file=sys.stderr)
    print(text)


def cmd_selftest(args: argparse.Namespace) -> None:
    ensure_browser_path()
    results = []

    try:
        from scrapling import __version__ as ver
        results.append(("scrapling 版本", True, ver))
    except Exception as exc:
        results.append(("scrapling 版本", False, str(exc)))
        ver = "?"

    try:
        resp = http_fetch("https://quotes.toscrape.com/", args)
        ok = resp.status == 200 and len(resp.css(".quote")) >= 10
        results.append(("HTTP 指纹通道", ok, f"{resp.status} / {len(resp.css('.quote'))} 条"))
    except Exception as exc:
        results.append(("HTTP 指纹通道", False, str(exc)))

    try:
        resp = stealth_fetch("https://quotes.toscrape.com/js/", args)
        ok = resp.status == 200 and len(resp.css(".quote")) >= 10
        results.append(("浏览器隐身通道", ok, f"{resp.status} / {len(resp.css('.quote'))} 条"))
    except Exception as exc:
        results.append(("浏览器隐身通道", False, str(exc)))

    try:
        resp = http_fetch("https://quotes.toscrape.com/", args)
        md = resp.markdown(css_selector=".quote .text")
        results.append(("Markdown 转换", len(md) > 50, f"{len(md)} 字符"))
    except Exception as exc:
        results.append(("Markdown 转换", False, str(exc)))

    print(f"\ndaji 抓取引擎自检（Scrapling {ver}）\n" + "=" * 52)
    for name, ok, note in results:
        print(f"{'✅' if ok else '❌'} {name:<18} {note}")
    bad = [r for r in results if not r[1]]
    print("=" * 52)
    print(f"{len(results) - len(bad)}/{len(results)} 通过")
    if bad:
        print("有通道没通，看上面 ❌ 那几行的说明；浏览器通道常见原因是没装 Chromium：", file=sys.stderr)
        print("  patchright install chromium  ，或把 SCRAPLING_EXECUTABLE_PATH 指向已安装的 Chrome",
              file=sys.stderr)
        raise SystemExit(1)


# ----------------------------------------------------------------------------
# 入口
# ----------------------------------------------------------------------------


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(
        prog="zs",
        description="daji 抓取引擎：单页抓取 / 列表结构化 / 整站爬取 / 转 Markdown / 站点探测",
    )
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("fetch", help="抓单个页面")
    p.add_argument("url")
    p.add_argument("--extract", choices=["auto", "html", "text", "markdown", "json"], default="auto")
    p.add_argument("--css", help="只提取匹配的片段")
    p.add_argument("--out")
    p.add_argument("--links", action="store_true", help="同时输出页面所有外链")
    p.add_argument("--out-links", dest="out_links", help="外链写到这个文件")
    p.add_argument("--title", action="store_true", help="顺便打印标题")
    build_common(p)
    build_browser_opts(p)
    p.set_defaults(func=cmd_fetch)

    p = sub.add_parser("scrape", help="列表页结构化提取，支持翻页")
    p.add_argument("url")
    p.add_argument("--item", required=True, help="每条数据的外层选择器，如 .quote")
    p.add_argument("--field", action="append", default=[], help="字段，可多次：名称=选择器")
    p.add_argument("--next", dest="next_selector", help="下一页链接选择器，如 li.next a::attr(href)")
    p.add_argument("--max-pages", dest="max_pages", type=int, default=1)
    p.add_argument("--limit", type=int, default=0, help="最多要多少条")
    p.add_argument("--delay", type=float, default=1.0, help="翻页间隔秒数")
    p.add_argument("--dedup", help="按这个字段去重")
    p.add_argument("--out", help="输出文件，后缀决定格式 .csv/.json/.jsonl")
    build_common(p)
    build_browser_opts(p)
    p.set_defaults(func=cmd_scrape)

    p = sub.add_parser("crawl", help="整站爬取（并发+限速+断点续爬）")
    p.add_argument("url")
    p.add_argument("--item", help="每条数据的外层选择器（--to-markdown 时可省）")
    p.add_argument("--field", action="append", default=[], help="字段，可多次：名称=选择器")
    p.add_argument("--follow", help="只跟进匹配这个 CSS 的链接")
    p.add_argument("--allow", help="URL 白名单正则")
    p.add_argument("--deny", help="URL 黑名单正则，如 /tag/|/author/")
    p.add_argument("--allow-hosts", dest="allow_hosts", help="允许的域名，逗号分隔")
    p.add_argument("--any-domain", dest="any_domain", action="store_true", help="不限域名（慎用）")
    p.add_argument("--max-pages", dest="max_pages", type=int, default=0)
    p.add_argument("--concurrency", type=int, default=4)
    p.add_argument("--delay", type=float, default=0.5)
    p.add_argument("--no-autothrottle", dest="no_autothrottle", action="store_true")
    p.add_argument("--obey-robots", dest="obey_robots", action="store_true")
    p.add_argument("--crawldir", help="断点目录；给了就能 Ctrl+C 暂停、重跑继续")
    p.add_argument("--checkpoint-interval", dest="checkpoint_interval", type=float, default=60)
    p.add_argument("--to-markdown", dest="to_markdown", action="store_true", help="每页转成 markdown 条目")
    p.add_argument("--css", help="转 Markdown 时只取匹配片段")
    p.add_argument("--out")
    build_common(p)
    build_browser_opts(p)
    p.set_defaults(func=cmd_crawl)

    p = sub.add_parser("site2md", help="整站转 Markdown（RAG 语料）")
    p.add_argument("url")
    p.add_argument("--out-dir", dest="out_dir", default="markdown_pages")
    p.add_argument("--max-pages", dest="max_pages", type=int, default=50)
    p.add_argument("--css", help="只转这部分")
    p.add_argument("--concurrency", type=int, default=3)
    p.add_argument("--delay", type=float, default=0.5)
    p.add_argument("--crawldir", help="断点目录")
    p.add_argument("--checkpoint-interval", dest="checkpoint_interval", type=float, default=60)
    p.add_argument("--out", help="索引 CSV")
    build_common(p)
    p.set_defaults(func=cmd_site2md)

    p = sub.add_parser("probe", help="探测站点该用哪条通道")
    p.add_argument("url")
    p.add_argument("--css", help="用这个选择器判断内容是否真的渲染出来了")
    p.add_argument("--out")
    build_common(p)
    build_browser_opts(p)
    p.set_defaults(func=cmd_probe)

    p = sub.add_parser("selftest", help="环境自检")
    build_common(p)
    p.set_defaults(func=cmd_selftest)

    return ap


def main() -> None:
    ap = build_parser()
    args = ap.parse_args()
    setup_logging(getattr(args, "verbose", False))
    if not hasattr(args, "solve_cloudflare"):
        args.solve_cloudflare = False
    try:
        args.func(args)
    except KeyboardInterrupt:
        print("\n中断。如果用了 --crawldir，重跑同一条命令会从断点继续。", file=sys.stderr)
        raise SystemExit(130)
    except SystemExit:
        raise
    except Exception as exc:
        fail(f"{type(exc).__name__}: {exc}", "加 -v 看详细日志；被盾就加 --mode stealth --solve-cloudflare")


if __name__ == "__main__":
    main()
