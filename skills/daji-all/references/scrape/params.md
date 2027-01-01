# 参数全表

四部分：命令行参数 / HTTP 通道参数 / 浏览器通道参数 / 爬虫与请求对象。
写代码时照着抄，别再猜参数名。

---

## 1. 命令行（`tools/zs`）

### 1.1 所有子命令通用

| 参数 | 默认 | 说明 |
|---|---|---|
| `--mode auto\|http\|stealth` | auto | 通道选择；auto 会按四类信号自动升级 |
| `--timeout N` | 30 | 超时秒数（浏览器通道最少按 30s 算） |
| `--retries N` | 2 | 失败重试次数 |
| `--proxy URL` | 无 | `http://user:pass@host:port` |
| `--headers JSON` | 无 | 额外请求头 |
| `--cookies FILE` | 无 | 读 cookies（JSON 对象或数组） |
| `--save-cookies FILE` | 无 | 抓完写回 cookies |
| `--impersonate NAME` | chrome | TLS 指纹（chrome/firefox…） |
| `-v, --verbose` | 关 | 打开 INFO 日志 |

浏览器相关（fetch/scrape/probe 有）：

| 参数 | 说明 |
|---|---|
| `--solve-cloudflare` | 尝试过 Cloudflare 盾 |
| `--wait-ms N` | 进页面后再等 N 毫秒 |
| `--wait-selector SEL` | 等该元素可见再抓（最准） |
| `--locale zh-CN` | 浏览器语言 |
| `--show-browser` | 非 headless（本机调试） |
| `--block-images` | 不加载图片/字体，提速 |

### 1.2 `fetch`

| 参数 | 说明 |
|---|---|
| `--extract auto\|html\|text\|markdown\|json` | 输出形态 |
| `--css SEL` | 只取匹配片段 |
| `--out FILE` | 写文件（不给就打印，超 2 万字符截断） |
| `--links` | 输出页面所有外链 |
| `--out-links FILE` | 外链写到文件 |
| `--title` | 顺便打印标题 |

### 1.3 `scrape`

| 参数 | 说明 |
|---|---|
| `--item SEL` | **必填**，每条数据的外层容器 |
| `--field "名称=选择器"` | 可多次；`名称[]=` 收全部；`|html` 取 HTML |
| `--next SEL` | 下一页链接选择器 |
| `--max-pages N` | 默认 1 |
| `--limit N` | 最多多少条 |
| `--delay S` | 翻页间隔，默认 1 |
| `--dedup 字段` | 去重 |
| `--out FILE` | `.csv/.json/.jsonl` |

### 1.4 `crawl`

| 参数 | 默认 | 说明 |
|---|---|---|
| `--item` / `--field` | 无 | 抽取模式必填 |
| `--follow SEL` | 无 | 只跟这些链接（不给就全站内链接） |
| `--allow REGEX` | 无 | URL 白名单 |
| `--deny REGEX` | 无 | URL 黑名单（优先级高于 allow） |
| `--allow-hosts a,b` | 起始域名 | 域名白名单 |
| `--any-domain` | 关 | 不限域名（慎用） |
| `--max-pages N` | 0=不限 | **页面数**上限 |
| `--concurrency N` | 4 | 全局并发 |
| `--delay S` | 0.5 | 下载延迟 |
| `--no-autothrottle` | 关 | 关闭自适应限速 |
| `--obey-robots` | 关 | 尊重 robots.txt |
| `--crawldir DIR` | 无 | 断点目录（给了才能续） |
| `--checkpoint-interval S` | 60 | 多久存一次断点 |
| `--to-markdown` | 关 | 每页转 markdown 条目 |
| `--css SEL` | 无 | 转 markdown 时只取这段 |
| `--out FILE` | 无 | 导出 |

### 1.5 `site2md`

| 参数 | 默认 | 说明 |
|---|---|---|
| `--out-dir DIR` | markdown_pages | 每页一个 .md |
| `--max-pages N` | 50 | 页数上限 |
| `--css SEL` | 无 | 只转这段 |
| `--concurrency N` | 3 | 并发 |
| `--delay S` | 0.5 | 延迟 |
| `--crawldir` | 无 | 断点 |
| `--out FILE` | 无 | 索引 CSV（url/title） |

### 1.6 `probe`

`--css SEL`（用哪个选择器判断内容是否真渲染出来）、`--out`。

---

## 2. HTTP 通道参数（`Fetcher.get/post/put/delete`）

### 2.1 会话级（`RequestsSession`）

| 参数 | 类型 | 说明 |
|---|---|---|
| `impersonate` | str \| list | TLS 指纹；给列表则每次随机挑一个 |
| `http3` | bool | 走 QUIC |
| `stealthy_headers` | bool | 自动补真实浏览器头 + Google Referer |
| `headers` | dict | 默认请求头 |
| `proxies` | dict | 按协议配代理 |
| `proxy` | str | 单代理 |
| `proxy_auth` | (user, pass) | 代理认证 |
| `proxy_rotator` | ProxyRotator | 代理轮换 |
| `timeout` | int/float | 超时秒 |
| `retries` | int | 重试次数 |
| `retry_delay` | int | 重试间隔秒 |
| `follow_redirects` | bool \| str | `True` / `"safe"` / `"all"` / `"obeycode"` / `"firstonly"` |
| `max_redirects` | int | 最大跳转数 |
| `verify` | bool | 校验 TLS 证书 |
| `cert` | str \| tuple | 客户端证书 |
| `selector_config` | dict | 传给 Selector 的配置（如 adaptive/storage） |

### 2.2 请求级（`GetRequestParams` / `DataRequestParams`）

GET 额外：`params`（dict/list/tuple）、`cookies`、`auth=(user,pass)`
POST/PUT/DELETE 额外：`data`、`content`（bytes）、`json`

```python
Fetcher.post(url, json={"a": 1}, headers={"X-Token": "..."}, timeout=10)
```

### 2.3 异步版

```python
from scrapling.fetchers import AsyncFetcher
resp = await AsyncFetcher.get(url)
```

并发抓一批页面时用它，别用同步的套线程池。

---

## 3. 浏览器通道参数（`StealthyFetcher.fetch` / `StealthySession`）

### 3.1 会话/页面

| 参数 | 默认 | 说明 |
|---|---|---|
| `headless` | True | 无头；调试设 False |
| `max_pages` | 1 | 一个会话最多开几个页面 |
| `disable_resources` | False | 不加载图片/字体/媒体（提速） |
| `network_idle` | False | 等网络空闲 |
| `load_dom` | True | 等 DOMContentLoaded |
| `pierce_shadow` | False | 穿透 Shadow DOM |
| `wait_selector` | None | 等元素出现 |
| `wait_selector_state` | visible | attached/visible/hidden/detached |
| `wait` | 0 | 死等秒数 |
| `timeout` | 30000 | **毫秒**（注意单位） |
| `cookies` | None | [{name,value,domain,path}] |
| `google_search` | False | 从 Google 搜索页进入（带 referer 链） |
| `locale` | None | `zh-CN` |
| `timezone_id` | None | `Asia/Shanghai` |
| `useragent` | None | 指定 UA |
| `extra_headers` | None | 额外头 |
| `init_script` | None | 页面加载前注入脚本 |
| `user_data_dir` | None | 持久化用户目录（保留登录态） |
| `page_action` | None | 导航后执行的交互函数 |
| `page_setup` | None | 建页面时执行的函数 |
| `blocked_domains` | None | 不加载的域名集合 |
| `block_ads` | False | 拦广告 |
| `record_requests` | False | 记录网络请求（找接口用） |
| `max_recorded_requests` | 50 | 记录上限 |
| `dns_over_https` | False | DoH |
| `retries` / `retry_delay` | 0 / 0 | 失败重试 |
| `proxy` | None | 代理 |
| `proxy_rotator` | None | 轮换 |
| `real_chrome` | False | 用系统真 Chrome（不是下载的 Chromium） |
| `additional_args` | None | 透传给底层 |
| `extra_flags` | None | 额外启动参数 |
| `additional_args` | dict | 其它浏览器参数 |

### 3.2 隐身开关（`_StealthOptions`）

| 参数 | 说明 |
|---|---|
| `solve_cloudflare` | 尝试过 CF 盾 |
| `hide_canvas` | Canvas 指纹加噪 |
| `allow_webgl` | 是否允许 WebGL |
| `block_webrtc` | 阻断 WebRTC（防真实 IP 泄露） |

### 3.3 环境变量

| 变量 | 作用 |
|---|---|
| `SCRAPLING_EXECUTABLE_PATH` | 指定浏览器可执行文件（优先级最高） |

### 3.4 页面动作（`page_action` 里能干什么）

```python
def action(page):
    page.wait_for_selector(".list")          # 等元素
    page.click("button.more")                # 点击
    page.fill("input[name=q]", "关键词")      # 填输入
    page.select_option("select#city", "2")   # 下拉
    page.check("input#agree")                # 勾选
    page.mouse.wheel(0, 3000)                # 滚动
    page.mouse.move(100, 200); page.mouse.click(100, 200)
    page.keyboard.press("Enter")
    page.wait_for_timeout(1000)              # 等 1 秒
    page.screenshot(path="shot.png")         # 截图
```

---

## 4. 爬虫与请求对象

### 4.1 `Spider` 类属性

| 属性 | 默认 | 说明 |
|---|---|---|
| `name` | **必填** | 不给直接报错 |
| `start_urls` | `[]` | 起始地址 |
| `allowed_domains` | `set()` | 域名白名单（含子域）；空=不限 |
| `robots_txt_obey` | False | 遵守 robots |
| `concurrent_requests` | 4 | 全局并发 |
| `concurrent_requests_per_domain` | 0 | 单域名并发，0=不限 |
| `download_delay` | 0.0 | 下载延迟 |
| `max_blocked_retries` | 3 | 被挡重试次数 |
| `autothrottle_enabled` | False | 自适应限速 |
| `autothrottle_start_delay` | 5.0 | 起始延迟 |
| `autothrottle_max_delay` | 60.0 | 延迟上限 |
| `autothrottle_target_concurrency` | None | 目标并发（默认取单域名并发） |
| `autothrottle_block_backoff` | True | 被挡时按 Retry-After 或翻倍退避 |
| `fp_include_kwargs` | False | 指纹是否含请求参数 |
| `fp_keep_fragments` | False | 指纹保留 #fragment |
| `fp_include_headers` | False | 指纹含请求头 |
| `logging_level` | DEBUG | 建议 INFO/WARNING |
| `log_file` | None | 日志文件 |
| `development_mode` / `development_cache_dir` | False / None | 开发时缓存响应，省重复请求 |

### 4.2 `Spider` 钩子

| 方法 | 说明 |
|---|---|
| `configure_sessions(manager)` | **必须实现**（默认会加一个 FetcherSession） |
| `start_requests()` | 自定义起始请求（可加头/改 session/换回调） |
| `parse(response)` | **必填**，async generator |
| `on_start(resuming)` | 开始前（resuming 表示从断点恢复） |
| `on_close()` | 结束后 |
| `on_error(request, error)` | 单个请求失败 |
| `on_scraped_item(item)` | 每条数据清洗；返回 None 丢弃 |
| `is_blocked(response)` | 判定是否被挡（建议重写，识别验证码页） |
| `retry_blocked_request(request, response)` | 重排前改请求（换代理/换头） |

### 4.3 `Request`

```python
Request(
    url,
    sid="",                 # 用哪个会话；空=默认
    callback=...,           # 用哪个回调；空=parse
    priority=0,             # 越大越先抓
    dont_filter=False,      # True=允许重复抓
    meta={},                # 自定义附加数据
    **kwargs                # 透传给 session 的请求参数（headers/cookies...）
)
```

`response.follow(url, callback=..., priority=..., meta=..., **kwargs)` 是捷径：
自动处理 session/callback 继承、相对链接、Referer 链。

### 4.4 `Response`

| 属性/方法 | 说明 |
|---|---|
| `.status` | 状态码 |
| `.reason` | 状态文本 |
| `.headers` | 响应头 |
| `.cookies` | cookies |
| `.body` | 原始 bytes |
| `.url` | 最终 URL（跟随跳转后） |
| `.method` | 请求方法 |
| `.history` | 重定向历史 |
| `.meta` | 请求带的 meta |
| `.request` | 对应的 Request（爬虫里） |
| `.css() / .xpath() / .re()` | 解析（Response 继承 Selector） |
| `.markdown(css_selector=None, main_content_only=False)` | 转 Markdown |
| `.json()` | 响应是 JSON 时转 dict |
| `.follow(...)` | 生成下一个 Request |

### 4.5 导出（`ItemList`）

```python
items.to_csv("a.csv", fields=["标题","价格"], delimiter=",")
items.to_json("a.json", indent=True)
items.to_jsonl("a.jsonl")
items.to_xml("a.xml", root_tag="items", item_tag="item", indent=True)
```

---

## 5. 推荐配置档（照抄）

### 档 1：普通静态站（最省资源）

```bash
zs crawl "$URL" --mode http --concurrency 5 --delay 0.5 --crawldir .crawl_x
```

### 档 2：有点反爬的站

```bash
zs crawl "$URL" --mode http --concurrency 2 --delay 2 \
  --impersonate chrome --headers '{"Referer":"https://www.google.com/"}' --crawldir .crawl_x
```

### 档 3：JS 渲染站

```bash
# 单页/列表：scrape 是线性翻页，靠 delay 控制节奏
zs scrape "$URL" --mode stealth --delay 2 --max-pages 20 --out a.csv
# 整站：crawl 支持浏览器通道，配低并发
zs crawl "$URL" --mode stealth --concurrency 2 --delay 2 --crawldir .crawl_x
```

### 档 4：Cloudflare / 强防护

```bash
zs fetch "$URL" --mode stealth --solve-cloudflare --wait-ms 5000 --proxy "$PROXY"
```

### 档 5：要登录

```bash
zs crawl "$URL" --mode stealth --cookies cookies.json --save-cookies cookies.json \
  --concurrency 1 --delay 2 --crawldir .crawl_x
```

### 档 6：接口站（最快）

```bash
zs fetch "https://api.site.com/list?page=1" --mode http --extract json --out p1.json
```

**通用原则**：能 HTTP 不 stealth；能接口不页面；并发从 2 起步往上加，被限流就退回去。
