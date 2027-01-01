# 内部逻辑（源码级拆解）

这份文档回答一个问题：**一条 `zs scrape` 命令，到底经过了哪些环节，每一环可能在哪出问题。**

不用背，遇到怪问题回来查对应那一层就行。

---

## 0. 一次请求的完整数据流

```
zs scrape URL --item ... --field ...
        │
        ├─1 参数层      解析 --field/--next/--mode，决定通道
        │
        ├─2 传输层      HTTP（curl_cffi + TLS 指纹）
        │                 └ 判定不够用 → 浏览器层（Playwright + 反检测）
        │
        ├─3 响应层      ResponseFactory：编码推断 / 解压 / 重定向历史 / 大 body 保护
        │
        ├─4 解析层      Selector（lxml）：CSS → XPath → 节点 → 取值
        │                 └ 自适应：结构相似度打分重新定位
        │
        ├─5 调度层      （crawl 才有）队列 / 去重指纹 / 并发闸门 / 限速 / 重试 / 断点
        │
        └─6 输出层      dict → CSV / JSON / JSONL / Markdown
```

**排错口诀**：先看第 2 层拿到了什么（状态码、字节数），再看第 4 层匹配到几条，
最后才怀疑第 5 层的调度。90% 的「抓不到」都死在第 2 层或第 4 层。

---

## 1. 传输层 A：HTTP 引擎（`engines/static.py`）

### 1.1 它到底是什么

不是 `requests`，是 **curl_cffi** —— 用 curl 的 libcurl 内核，但能**伪造浏览器的 TLS 握手指纹**（JA3/JA4）
和 HTTP/2 帧序列。这是它绕过大部分「检测非浏览器客户端」风控的根本原因。

```python
Fetcher.get(url, impersonate="chrome")   # 伪装成某个版本的 Chrome
```

`impersonate` 可以是单个、也可以给列表（每次随机挑一个），这样指纹不固定。
可用值随 curl_cffi 版本变化（chrome / chrome110 / chrome120 / chrome131 / firefox / safari 等），
不确定就不传，默认 `chrome`。

### 1.2 参数合并规则（请求级覆盖会话级）

`_ConfigurationLogic._merge_request_args()` 的逻辑：

```
最终参数 = 会话默认值  ←被覆盖←  本次请求参数
```

意味着：`FetcherSession(timeout=30)` 建会话后，单次 `session.get(url, timeout=5)` 用 5 秒。
`zs` 工具里没有会话概念（每次都新建），但你自己写 Python 时要记住这个优先级。

### 1.3 请求头是怎么补的（`_headers_job`）

开了 `stealthy_headers=True` 时：

1. 合并会话头 + 请求头（请求头优先，大小写不敏感去重）
2. **没有 `referer` 就自动补 `https://www.google.com/`**（伪装成从 Google 点进来的）
3. 没有开 impersonate 时，用 `browserforge` 生成一整套真实浏览器头
   （`sec-ch-ua`、`accept-language`、`sec-fetch-*` 这一套）

所以日志里老看到 `(referer: https://www.google.com/)` —— 这是正常的伪装，不是你设错了。

### 1.4 代理

三种写法，按需要选：

```python
Fetcher.get(url, proxy="http://user:pass@host:port")
Fetcher.get(url, proxies={...})              # 更细的配置
Fetcher.get(url, proxy_rotator=ProxyRotator([...]))   # 每次请求轮换
```

`ProxyRotator` 在 `scrapling.engines.toolbelt.proxy_rotation`，支持失败自动换下一个。

### 1.5 重试

`retries=N` + `retry_delay=S`：失败（连接错误、超时、5xx）按次数重试。
注意这跟爬虫层的「被判定为 blocked 的重试」是两套机制：

- 传输层重试：网络层面的失败
- 调度层重试：拿到了响应，但内容说明被挡（403/429/验证码页），会重新排队

### 1.6 http3

`http3=True` 走 QUIC。少数站点对 HTTP/3 更友好，但兼容性一般，非必要不开。

---

## 2. 传输层 B：浏览器引擎（`engines/_browsers/`）

### 2.1 组成

- **Playwright** 驱动 Chromium
- **patchright** 是 Playwright 的反检测分支（改掉了 `navigator.webdriver`、CDP 可见性等特征）
- **browserforge** 生成与指纹一致的 UA/时区/语言/屏幕参数
- **playwright-blocker** 拦广告/跟踪脚本，加速

### 2.2 启动参数里的三个清单（`engines/constants.py`）

| 清单 | 作用 |
|---|---|
| `HARMFUL_ARGS` | 必须**移除**的参数（`--enable-automation` 这类会暴露自动化） |
| `DEFAULT_ARGS` | 提速/降噪的默认参数（禁用崩溃上报、首次运行向导等） |
| `STEALTH_ARGS` | 伪装参数（`--test-type`、`--mute-audio`、`--disable-blink-features=AutomationControlled` 类） |

这就是为什么它比直接用 Playwright 更不容易被识别。

### 2.3 隐身做了什么

`_stealth.py` 在页面初始化前注入脚本，覆盖：

- `navigator.webdriver` → false
- `navigator.plugins` / `mimeTypes` → 伪造
- WebGL 渲染器信息（`allow_webgl=False` 可关）
- Canvas 指纹加噪（`hide_canvas=True`）
- WebRTC 泄露真实 IP（`block_webrtc=True`）
- 权限查询、`chrome.runtime`、语言/时区一致性

### 2.4 Cloudflare 怎么过的（`solve_cloudflare=True`）

流程大致是：

```
打开页面 → 检测是否存在 CF 挑战特征（iframe/turnstile/just a moment）
   ├ 有 → 等待挑战脚本执行 → 必要时点击 checkbox → 轮询页面直到出现真实内容
   └ 无 → 正常返回
```

**它不是万能**：CF 的「托管挑战」和 Turnstile 可过；「JS 挑战 + 严格指纹校验 + IP 信誉差」
经常还是过不去。这时候换代理出口比加参数有效。

### 2.5 等待策略（决定你抓到的页面是哪一版）

| 参数 | 含义 | 什么时候用 |
|---|---|---|
| `load_dom=True` | 等 DOMContentLoaded | 内容在 HTML 里，只是需要渲染 |
| `network_idle=True` | 等网络空闲（无请求 500ms） | 数据由 XHR 拉取 |
| `wait_selector=".item"` | 等某个元素可见 | **最准**，知道目标元素时首选 |
| `wait=3` | 死等 3 秒 | 兜底，慢且不保证 |
| `wait_selector_state` | `attached/visible/hidden/detached` | 元素出现但不可见时用 attached |

`zs` 默认 `network_idle=True`；你给 `--wait-selector` 就额外等那个元素。

### 2.6 页面交互（`page_action` / `page_setup`）

`page_setup` 在建页面时执行（设置视口、注入脚本）；
`page_action` 在导航后执行（滚动、点击、填表单）。

```python
def action(page):
    page.mouse.wheel(0, 5000)
    page.wait_for_timeout(1500)
    page.click("button.load-more")

StealthyFetcher.fetch(url, page_action=action)
```

支持的动作集在 `core/ai/_browser_actions.py`（鼠标移动/点击/拖拽、按键、滚动、等待、
选择框、单选/复选、对话框处理等），MCP 模式下 AI 可以直接调这些。

### 2.7 资源拦截（提速 3-10 倍）

```python
disable_resources=True     # 直接不加载图片/字体/媒体
block_ads=True             # 拦广告域
blocked_domains={"a.com"}  # 自定义黑名单
```

`zs fetch --block-images` 就是开了第一项。抓文本数据时非常划算。

### 2.8 记录网络请求（找接口神器）

`record_requests=True` + `max_recorded_requests=N`：把页面发出的所有 XHR/fetch 记下来
（URL、方法、请求头、响应体）。做「页面抓不到但接口有数据」的站，先开这个看一眼，
比人肉翻 DevTools 快。

---

## 3. 解析层（`parser.py`）

### 3.1 Selector 是什么

对 `lxml.html.HtmlElement` 的包装，不是继承（lxml 元素不能 pickle，会影响断点/多进程）。
构造参数：

| 参数 | 作用 |
|---|---|
| `content` | HTML 字符串/字节 |
| `url` | 存起来用于相对链接解析、自适应存储的键 |
| `encoding` | 默认 utf-8（响应层会先推断） |
| `huge_tree` | 默认 True，允许解析超大文档（长列表页必须开） |
| `keep_comments` | 默认 False，解析时丢掉注释 |
| `adaptive` | 全局开关，关掉后所有 adaptive 参数失效 |
| `storage` / `storage_args` | 自适应数据的存储后端（默认 SQLite） |

内部用 `lxml.HTMLParser(recover=True, remove_blank_text=True, huge_tree=True, default_doctype=True)`。
`recover=True` 意味着**残缺 HTML 也能解析**，不会因为少个闭合标签就整页失败。

### 3.2 CSS 是怎么变成 XPath 的

`css()` 内部调用 `_css_to_xpath()`（cssselect 的翻译器 + 自定义扩展），然后统一走 `xpath()`。
所以：

- **CSS 和 XPath 的能力是同一套**，区别只是写法
- 自定义伪元素 `::text` / `::attr(x)` 被翻译成 XPath 的 `text()` / `@x`
- 因为翻译成 XPath，**伪元素必须放在选择器末尾**，中间插一个就报
  `Got pseudo-element ::text not at the end of a selector`

### 3.3 元素节点 vs 文本节点（最重要的一个区别）

```python
node = page.css(".title")        # Selectors（元素）
node[0].get()                    # → '<h2 class="title">你好</h2>'   外层 HTML
node[0].text                     # → '你好'（只有直接文本，不含子元素）
node[0].get_all_text(strip=True) # → '你好 副标题'（含所有子孙文本）

text = page.css(".title::text")  # Selectors（文本节点）
text[0].get()                    # → '你好'
```

判定方法：`isinstance(node._root, str)` 为真 → 文本/属性节点；否则是元素。

`get_all_text()` 会跳过 `<script>` `<style>`，并可过滤纯空白，是做文本抽取的正确入口。

### 3.4 自适应元素跟踪的算法（`relocate`）

**打分维度**（每项算一个 0~1 的相似度，最后取平均 × 100）：

| 维度 | 算法 |
|---|---|
| 标签名 | 相同得 1，不同得 0 |
| 文本 | `difflib.SequenceMatcher().ratio()` |
| 属性字典 | key 序列相似度 × 0.5 + value 序列相似度 × 0.5 |
| class / id / href / src | 各自单独算一次文本相似度（结构性大改时靠这个救） |
| 元素路径（path） | 文本相似度 |
| 父节点名 / 父属性 / 父文本 | 各算一次（父级是重要上下文） |
| 兄弟节点 | 序列相似度 |

**判定**：拿最高分，且 ≥ `percentage`（默认 40，即 40%）就采用；
可能返回**多个**同分元素（列表场景正好需要）。

**存储**：`save(element, identifier)` 把元素特征写成字典存进 SQLite，
键是 `(url, identifier)`；`retrieve(identifier)` 取回来；`relocate()` 重新匹配。

**局限（必须知道）**：
- 只看结构不看语义，列表里相似的卡片容易混淆
- 同页面多个相同结构元素会一起命中
- 网站整站换模板（比如 div → article）时，命中率会掉，但通常还能靠 path/parent 捞回来

### 3.5 其它实用方法

```python
page.json()                          # 响应体是 JSON 时直接转 dict
page.re(r"(\d+)")                    # 正则提取（返回匹配的组）
page.re_first(r"(\d+)")              # 第一个
page.find_all("div", class_="item")  # BS 风格
page.find_by_text("下一页")           # 按文本找元素
page.find_similar(element)           # 找结构相似的元素（做「同类卡片」很灵）
page.generate_css_selector()         # 反推 CSS 路径
page.prettify()                      # 美化 HTML，调试用
page.urljoin(rel)                    # 相对转绝对
```

---

## 4. 调度层（`spiders/`）

### 4.1 队列与去重

- 队列不是简单的 FIFO，`Request` 有 `priority`（数字越大越先跑）
- 去重靠 **请求指纹**：`Request.update_fingerprint()` 把
  `URL（canonicalize 规范化）+ method + body + 关键 headers + session id` 做哈希
- `dont_filter=True` 可以强制重抓同一个 URL（比如带随机参数的接口）
- URL 规范化会把查询参数排序、去掉默认端口、去掉 fragment（`fp_keep_fragments` 可保留）

### 4.2 并发控制

两层闸门：

```
全局 CapacityLimiter(concurrent_requests)
   └ 单域名 CapacityLimiter(concurrent_requests_per_domain)  # 0 = 不限
```

### 4.3 延迟：谁说了算

```
实际延迟 = max(spider.download_delay,
               robots.txt 的 Crawl-delay,
               robots.txt 的 Request-rate 换算值)
```

开了 `robots_txt_obey` 才会去读 robots。对同一域名，延迟按域名缓存。

### 4.4 AutoThrottle：自适应限速的真实公式

```
目标延迟 target = 本次响应耗时 / target_concurrency
新延迟 = max((当前延迟 + target) / 2, target)

如果这次被判定为「被挡」：
    惩罚 = Retry-After（有就用） 或 当前延迟 × 2（BLOCK_BACKOFF_FACTOR）
    新延迟 = max(新延迟, 惩罚, 当前延迟)      ← 被挡绝不会让爬虫加速
    （所以是被挡一次，延迟翻倍，慢慢退避）

最后 clamp 到 [download_delay, autothrottle_max_delay]
```

参数对应：`autothrottle_start_delay`（起始 5s）、`autothrottle_max_delay`（上限 60s）、
`autothrottle_block_backoff`（默认开）。

**实践含义**：不要在开了 AutoThrottle 的同时又设很小的 `download_delay`，
下限是你的 `download_delay`，设 0.1 它也会跑到 0.1。

### 4.5 被挡重试链路

```
响应回来 → spider.is_blocked(response)
    ├ False → 正常处理
    └ True  → request._retry_count < max_blocked_retries
                → spider.retry_blocked_request(request, response)  # 可改代理/头
                → 重新入队（带退避）
              超过次数 → 放弃，计入 stats.blocked_requests_count
```

默认 `is_blocked` 只认状态码（BLOCKED_CODES：403/429/503 之类）。
**遇到「200 但内容是验证码页」必须自己重写这个钩子**：

```python
async def is_blocked(self, response):
    if response.status in (403, 429):
        return True
    return "验证" in str(response.css("title::text").get() or "")
```

### 4.6 断点（checkpoint）

- 文件：`<crawldir>/checkpoint.pkl`（pickle：待抓 Request 列表 + 已见指纹集合 + 统计）
- 写入：**原子写**（先写 `.tmp` 再 `replace`），避免半截文件
- 触发：每 `interval` 秒（默认 300）一次；**以及收到 SIGINT 时**
- 恢复：启动时 `load()` 成功 → 跳过 `start_requests()`，从队列续跑
- 完成：正常跑完 `cleanup()` 删掉
- 失败：pickle 读失败会**从头开始**（日志里 `Failed to load checkpoint`）

因为 Request 要能 pickle，`callback` 存的是方法名，恢复时重新绑定到 spider 实例上
（`_restore_callback`）。所以**别在回调上挂 lambda / 闭包**，那样断点会失效。

### 4.7 链接提取（`LinkExtractor`）

过滤链顺序：

```
取 tags/attrs（默认 a/area + href）
  → 转绝对 URL（urljoin）
  → allow 正则（有就必须匹配）
  → deny 正则（匹配就丢，优先级高于 allow）
  → allow_domains / deny_domains（域名及子域）
  → 丢掉 deny_extensions（默认掉 jpg/png/pdf/zip 等静态资源）
  → canonicalize（规范化去重）
```

`restrict_css` 可以限定只在某个容器里取链接（比正则好写），
`process` 可以传函数做自定义改写（返回 None 丢弃）。

### 4.8 结果与导出

```python
result = spider.start()
result.items            # ItemList，list[dict]
result.paused           # True = 是中断出来的，不是跑完
result.stats.to_dict()  # 请求数/失败/状态码分布/字节/QPS/各域名延迟
```

导出方法（`ItemList`）：

```python
items.to_csv(path, fields=None, delimiter=",")
items.to_json(path, indent=False)
items.to_jsonl(path)
items.to_xml(path, root_tag="items", item_tag="item", indent=True)
```

CSV 会自动处理字段并集、嵌套值转字符串、XML 非法标签名。

---

## 5. 集成层

### 5.1 命令行（`cli.py`）

官方 CLI 是 Click 写的，命令结构和我们的 `zs` 类似：
`extract get/post/put/delete`、`fetch`、`mcp`、`shell`、`install`。
区别：官方 CLI 更贴近「一次请求」，我们封装了字段映射、翻页、断点、CSV 导出这些**干活**要用的东西。

### 5.2 MCP / AI 集成（`core/ai/server.py`）

自带 MCP server，把抓取能力暴露成工具给 AI 调：

```bash
scrapling mcp               # 启动 MCP server
```

工具集大致包括：开/关浏览器会话、导航、抽取内容（text/markdown）、执行页面动作
（点击/输入/滚动/等待）、读取网络请求、截图等。
适合接 Claude Desktop / 其它支持 MCP 的客户端。

### 5.3 Scrapy 兼容（`integrations/scrapy.py`）

把 Scrapling 的 fetcher 当 Scrapy 的 downloader 用，主要为了拿 TLS 指纹 + 浏览器能力，
其它还是 Scrapy 的。

---

## 6. 设计取舍（什么时候该绕过封装）

| 场景 | 建议 |
|---|---|
| 单页、字段固定 | `zs fetch/scrape` 足够 |
| 列表 + 翻页 | `zs scrape` |
| 站内多级跳转 | `zs crawl --follow` |
| 要登录 + 复杂交互（点、滚、填表） | 自己写 Python，用 `StealthySession` + `page_action` |
| 数据在接口里 | 别爬页面，直接 `Fetcher.get(api)`，快一个数量级 |
| 数据量极大（百万级） | 分片 + 多机 + 外部队列；Spider 单机上限不高 |
| 需要增量更新 | 记录已抓 URL 指纹到自己的库，下次 `dont_filter` 控制 |

**封装的边界**：`zs` 覆盖 80% 的「抽数据」场景；一旦涉及交互、多步状态、反爬对抗，
就该掉到 Python 层，用本文档第 2 节的参数直接调 `StealthyFetcher/StealthySession`。

---

## 7. 版本差异提醒

本文档对应 **Scrapling 0.5.3**（`scrapling.__version__` 可查）。0.4 → 0.5 的变化：
爬虫从 `CrawlSpider` 模板改成 `Spider` 基类 + `configure_sessions`；
`StealthyFetcher` 参数归并到 `StealthSession` 的 TypedDict；
新增 `core/ai`（MCP）与 `spiders/templates`（crawler / sitemap / shopify / site_to_markdown）。

升级前先跑 `zs selftest`，再挑一个已知站点回归一遍——参数改名是最常见的坑。
