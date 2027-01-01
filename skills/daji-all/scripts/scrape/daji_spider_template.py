#!/usr/bin/env python3
"""
daji_spider_template.py — 自定义爬虫模板（照这个改就能用）

这个文件是一个「能直接跑通」的完整爬虫，不是伪代码：
    python daji_spider_template.py                      # 默认抓 quotes.toscrape.com 全站
    python daji_spider_template.py --url https://x.com --item ".card" \
        --field "标题=h3::text" --field "链接=a::attr(href)" \
        --crawldir .crawl_x --out out.csv --max-pages 200

它把 Scrapling Spider 引擎里最关键的四样东西都摆出来了：
    1. 会话配置（TLS 指纹 / 超时 / 重试 / 代理）
    2. 解析回调（yield dict 出数据；yield Request 继续爬）
    3. 断点续爬（crawldir + Ctrl+C 优雅暂停 + 重跑继续）
    4. 导出（CSV / JSON / JSONL）

要改成自己的爬虫，通常只动三处：
    START_URLS / ALLOWED_DOMAINS / parse() 里的选择器
"""

from __future__ import annotations

import argparse
import asyncio
import csv
import json
import logging
from pathlib import Path
from urllib.parse import urlparse

from scrapling.fetchers import FetcherSession
from scrapling.spiders import Spider
from scrapling.spiders.links import LinkExtractor


# ---------------------------------------------------------------------------
# 1) 默认配置区 —— 换成你的目标站
# ---------------------------------------------------------------------------

START_URLS = ["https://quotes.toscrape.com/"]
ALLOWED_DOMAINS = {"quotes.toscrape.com"}   # 出这个范围的链接一律不跟

ITEM_SELECTOR = ".quote"                     # 每条数据的外层容器
FIELD_SPECS = {
    "quote": ".text::text",
    "author": ".author::text",
    "tags": ".tags a::text[]",               # [] = 取全部，用 " | " 拼
}
NEXT_PAGE_SELECTOR = "li.next a"             # 只在「线性翻页」时用，见 SimpleSpider
FOLLOW_SELECTOR = ""                         # 只在「跟随链接」时用，如 "a.author"


# ---------------------------------------------------------------------------
# 选择器取值（跟 zs 命令行的 --field 语法一致）
# ---------------------------------------------------------------------------


def split_spec(spec: str) -> tuple[str, bool, str]:
    multi = spec.endswith("[]")
    if multi:
        spec = spec[:-2]
    elif "[]" in spec:
        spec, multi = spec.replace("[]", "", 1), True
    mode = "auto"
    if spec.endswith("|html"):
        spec, mode = spec[: -len("|html")], "html"
    elif spec.endswith("|text"):
        spec, mode = spec[: -len("|text")], "text"
    return spec, multi, mode


def pick(node, spec: str) -> str:
    selector, multi, mode = split_spec(spec)
    found = node.css(selector)
    if not found:
        return ""

    def one(el) -> str:
        # 注意：Scrapling 的 get() 对「元素」返回外层 HTML，只有 ::text/::attr() 才是纯值
        if mode == "html":
            try:
                return str(el.html_content).strip()
            except Exception:
                return str(el).strip()
        root = getattr(el, "_root", None)
        if isinstance(root, str):
            return root.strip()
        try:
            return str(el.get_all_text(separator=" ", strip=True)).strip()
        except Exception:
            return str(el.get()).strip()

    if multi:
        return " | ".join(v for v in (one(el) for el in found) if v)
    return one(found[0])


# ---------------------------------------------------------------------------
# 2) Spider 本体
# ---------------------------------------------------------------------------


class DajiSpider(Spider):
    """最常用的一种：列表页出数据 + 线性翻页。

    Spider 引擎会负责：并发、去重、限速、重试、断点、统计。
    你只需要写 parse()。
    """

    name = "daji-spider"
    start_urls = START_URLS
    allowed_domains = ALLOWED_DOMAINS

    # 并发与礼节奏（被网站限流就往小调）
    concurrent_requests = 4
    download_delay = 0.8
    autothrottle_enabled = True          # 自动根据响应延迟/429 调速
    autothrottle_start_delay = 3.0
    autothrottle_max_delay = 30.0

    # 被判定为「挡了」的状态码，自动重试
    max_blocked_retries = 3
    robots_txt_obey = False

    logging_level = logging.WARNING

    def __init__(self, args: argparse.Namespace) -> None:
        super().__init__(crawldir=args.crawldir, interval=args.checkpoint_interval)
        self.args = args
        self.page_count = 0

    # ---- 会话：这里是 HTTP 指纹通道；要 JS 渲染就换成 AsyncStealthySession ----
    def configure_sessions(self, manager) -> None:
        manager.add(
            "default",
            FetcherSession(
                impersonate="chrome",       # TLS/JA3 指纹伪装
                stealthy_headers=True,      # 自动补齐真实浏览器会发的头
                timeout=30,
                retries=2,
                follow_redirects=True,
                # proxy="http://user:pass@host:port",
            ),
        )

    async def parse(self, response):
        # 页数上限
        if self.args.max_pages and self.page_count >= self.args.max_pages:
            return
        self.page_count += 1

        # 出数据：yield 一个 dict 就是一条结果
        for node in response.css(self.args.item or ITEM_SELECTOR):
            row = {}
            for name, spec in (self.args.field_pairs or FIELD_SPECS).items():
                row[name] = pick(node, spec)
            row["_source"] = response.url
            yield row

        # 继续爬：
        #   a) 线性翻页（网站有「下一页」按钮）
        #   b) 跟随链接（详情页/分页/分类，靠选择器或正则框住）
        if self.args.follow:
            extractor = LinkExtractor(
                allow=self.args.allow or (),
                deny=self.args.deny or (),
                allow_domains=self.allowed_domains,
                restrict_css=self.args.follow,
            )
            for link in extractor.extract(response):
                yield response.follow(link, callback=self.parse)
        else:
            nxt = response.css(self.args.next or NEXT_PAGE_SELECTOR).first
            if nxt:
                href = nxt.attrib.get("href") if hasattr(nxt, "attrib") else None
                if href:
                    yield response.follow(str(href), callback=self.parse)

    # ---- 可选钩子：抓完一条可以做清洗，返回 None 就丢掉这条 ----
    async def on_scraped_item(self, item):
        for k, v in list(item.items()):
            if isinstance(v, str):
                item[k] = " ".join(v.split())
        return item

    async def on_error(self, request, error):
        self.logger.warning("抓取失败 %s: %s", request.url, error)


# ---------------------------------------------------------------------------
# 3) 导出
# ---------------------------------------------------------------------------


def export(items: list[dict], out: str) -> None:
    path = Path(out)
    path.parent.mkdir(parents=True, exist_ok=True)
    fmt = path.suffix.lower()

    if fmt == ".csv":
        fields: list[str] = []
        for item in items:
            for k in item:
                if k not in fields:
                    fields.append(k)
        with open(path, "w", newline="", encoding="utf-8-sig") as fh:
            writer = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore")
            writer.writeheader()
            writer.writerows(items)
    elif fmt in (".jsonl", ".ndjson"):
        path.write_text("\n".join(json.dumps(i, ensure_ascii=False) for i in items), encoding="utf-8")
    else:
        path.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"已导出 {len(items)} 条 → {path}")


# ---------------------------------------------------------------------------
# 4) 命令行
# ---------------------------------------------------------------------------


def parse_args() -> argparse.Namespace:
    ap = argparse.ArgumentParser(description="daji 自定义爬虫模板")
    ap.add_argument("--url", help="起始地址（默认抓 quotes.toscrape.com）")
    ap.add_argument("--item", help="每条数据的外层选择器")
    ap.add_argument("--field", action="append", default=[], help="字段，名称=选择器，可多次")
    ap.add_argument("--next", help="下一页选择器（默认 li.next a）")
    ap.add_argument("--follow", help="改为跟随链接模式，给 CSS 选择器")
    ap.add_argument("--allow", help="URL 白名单正则")
    ap.add_argument("--deny", help="URL 黑名单正则")
    ap.add_argument("--max-pages", dest="max_pages", type=int, default=0)
    ap.add_argument("--crawldir", help="断点目录；给了就能 Ctrl+C 后重跑继续")
    ap.add_argument("--checkpoint-interval", dest="checkpoint_interval", type=float, default=60)
    ap.add_argument("--out", default="daji_crawl_result.csv")
    args = ap.parse_args()

    args.field_pairs = {}
    for spec in args.field:
        if "=" not in spec:
            raise SystemExit(f'字段格式应为 名称=选择器，收到：{spec}')
        name, sel = spec.split("=", 1)
        args.field_pairs[name.strip()] = sel.strip()

    if args.url:
        DajiSpider.start_urls = [args.url]
        host = urlparse(args.url).hostname
        DajiSpider.allowed_domains = {host} if host else set()
    return args


def main() -> None:
    args = parse_args()
    spider = DajiSpider(args)
    result = spider.start()

    if result.paused:
        print(f"已暂停，断点存在 {args.crawldir}；重跑同一条命令接着爬。")
    print(f"统计：{result.stats.to_dict()}")
    export(list(result.items), args.out)


if __name__ == "__main__":
    main()
