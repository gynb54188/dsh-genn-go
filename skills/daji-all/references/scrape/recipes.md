# 实战配方

按「你要干的事」查，直接抄命令改 URL 和选择器。

---

## 0. 接到任务先做的三件事（5 分钟，省 2 小时）

```bash
# 1 探通道：能不能直连？要不要浏览器？
zs probe "https://target.com/list" --css ".item, li.product, article"

# 2 看结构：取一页 HTML，确认数据在不在初始 HTML 里
zs fetch "https://target.com/list" --extract html --out page.html
# 在 page.html 里搜你想要的字段名；搜不到 → 数据是 JS 渲染或者来自接口

# 3 定策略
#    数据在 HTML → scrape（列表页）或 crawl（多级）
#    数据在接口 → 直接抓接口（最快最稳）
#    数据要交互 → stealth + wait-selector / page_action
```

**别跳过第 1 步**。上来就 stealth 爬 1000 页，时间全耗在渲染上。

---

## 1. 分页的四种形态

### 1.1 「下一页」按钮

```bash
zs scrape "$URL" --item ".item" --field "标题=h3::text" \
  --next "a.next::attr(href)" --max-pages 100 --delay 1 --out a.csv
```

选择器写法取决于站点：`li.next a::attr(href)`、`a[rel=next]::attr(href)`、
`.pagination a:contains("下一页")::attr(href)`。

### 1.2 页码（1 2 3 … 10）

只有页码、没有 next 时，用 `crawl` 限定只跟分页容器：

```bash
zs crawl "$URL" --item ".item" --field "标题=h3::text" \
  --follow ".pagination a" --max-pages 60 --crawldir .crawl_p --out a.csv
```

### 1.3 URL 有规律（page=1..N）

不用爬虫，直接循环，最稳最快：

```bash
for i in $(seq 1 50); do
  zs fetch "https://site.com/list?page=$i" --extract html --out "p$i.html"
  sleep 1
done
```

或者抓接口：`https://site.com/api/list?page=$i&size=50` → `--extract json`。

### 1.4 无限滚动 / 加载更多

先看有没有对应的接口（`?page=2` 那种），有就直接打接口。
没有的话用浏览器滚动：

```python
from scrapling.fetchers import StealthyFetcher

def scroll(page):
    for _ in range(10):
        page.mouse.wheel(0, 4000)
        page.wait_for_timeout(1200)

resp = StealthyFetcher.fetch(url, headless=True, page_action=scroll,
                             wait_selector=".item", timeout=60000)
print(len(resp.css(".item")))
```

---

## 2. 登录态

### 2.1 用浏览器导出的 cookies（推荐）

1. 浏览器装 Cookie-Editor，登录目标站，导出 JSON
2. 存成 `cookies.json`
3. `zs fetch "$URL" --cookies cookies.json --save-cookies cookies.json`

`--save-cookies` 会把服务端刷新过的 cookie 写回，长任务建议带上。

### 2.2 用持久化的浏览器目录（保留登录态）

```python
StealthyFetcher.fetch(url, user_data_dir="./browser_profile", headless=False)
```

第一次手动登录，之后目录里有登录态，可以 headless 跑。
**注意**：这个目录等于账号凭据，别提交到代码库、别外传。

### 2.3 表单登录（每次都重登）

```python
from scrapling.fetchers import StealthySession

def login(page):
    page.fill("input[name=username]", USER)
    page.fill("input[name=password]", PWD)
    page.click("button[type=submit]")
    page.wait_for_selector(".dashboard")

with StealthySession(headless=True, page_action=login) as session:
    resp = session.fetch("https://site.com/data")
```

---

## 3. 数据在接口里（最省事的打法）

### 3.1 找接口

浏览器 F12 → Network → Fetch/XHR → 刷新页面 → 看哪个返回 JSON。
或者在 Python 里直接记录：

```python
StealthyFetcher.fetch(url, record_requests=True, max_recorded_requests=100)
# 会记录页面发出的所有请求，翻一遍就能找到数据接口
```

### 3.2 抓接口

```bash
zs fetch "https://api.site.com/v1/list?page=1&size=100" \
  --headers '{"Authorization":"Bearer xxx","Referer":"https://site.com/"}' \
  --extract json --out p1.json
```

### 3.3 接口有签名 / 加密参数

- 先看参数是不是时间戳 + md5（常见 `sign=md5(a+b+key)`），能在 JS 里找到算法
- 算法太复杂就别逆了，改用浏览器通道，让页面自己发请求、你只读渲染结果
- 极端的（验证码、设备指纹）→ 老实说爬不动，或降到人工/半自动

---

## 4. 反爬对抗的顺序（从便宜到贵）

```
1 补头（impersonate + stealthy_headers）        ← 免费
2 降频（delay 1-3s，并发 1-2）                   ← 免费
3 换浏览器（--mode stealth）                      ← 慢，但常常能过
4 过盾（--solve-cloudflare）                      ← 更慢
5 换出口（--proxy 住宅 IP）                       ← 花钱
6 换路子（找接口 / 换数据源 / 人工抽样）           ← 聪明
```

**别一上来就 3+5**。很多站只是查 UA 和频率，第 1-2 步就够了。

### 4.1 被 429

```
现象：状态 429，头里有 Retry-After: 60
做法：等（引擎的 AutoThrottle 会自动读 Retry-After 并退避）
      同时把并发降到 1，delay 加到 2-3 秒
```

### 4.2 返回 200 但是空壳/验证码页

```python
# 爬虫里重写判定
async def is_blocked(self, response):
    title = str(response.css("title::text").get() or "")
    if "验证" in title or "Just a moment" in title:
        return True
    return await super().is_blocked(response)
```

### 4.3 明明浏览器能看到、程序看不到

按顺序排查：
1. 是不是要登录（cookies）
2. 是不是地区限制（代理）
3. 是不是内容由 XHR 拉（等 `network_idle` 或 `wait_selector`）
4. 是不是首屏之外（滚动）
5. 是不是在 iframe 里（`page.frame_locator`）

---

## 5. 数据清洗

### 5.1 在爬虫钩子里统一洗

```python
async def on_scraped_item(self, item):
    for k, v in list(item.items()):
        if not isinstance(v, str):
            continue
        v = " ".join(v.split())                       # 压空白
        v = v.replace("\u3000", " ").strip()
        item[k] = v or None                           # 空串统一成 None
    # 价格：¥1,299.00 → 1299.0
    if item.get("价格"):
        item["价格"] = float(re.sub(r"[^\d.]", "", item["价格"]) or 0)
    return item
```

### 5.2 去重

- 单页内：`--dedup 链接`
- 跨批次：抓完按主键（URL / ID）建 set，合并时过滤
- 近似重复：标题/正文做 simhash 或 `difflib.SequenceMatcher` 比阈值

### 5.3 增量更新（只抓新的）

```python
import json, pathlib
seen_file = pathlib.Path("seen.json")
seen = set(json.loads(seen_file.read_text())) if seen_file.exists() else set()

# 抓到的每条
for url in urls:
    if url in seen:
        continue
    ... 抓取 ...
    seen.add(url)

seen_file.write_text(json.dumps(sorted(seen), ensure_ascii=False))
```

### 5.4 日期统一

```python
import re, datetime
def norm_date(s):
    s = s.strip()
    m = re.search(r"(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})", s)
    if m:
        return f"{m[1]}-{int(m[2]):02d}-{int(m[3]):02d}"
    m = re.search(r"(\d+)\s*(分钟|小时|天)前", s)
    if m:
        delta = {"分钟": "minutes", "小时": "hours", "天": "days"}[m[2]]
        return (datetime.datetime.now() - datetime.timedelta(**{delta: int(m[1])})).strftime("%Y-%m-%d %H:%M")
    return s
```

---

## 6. 大任务（几千页以上）

### 6.1 铁律

1. 必须 `--crawldir`（断了能续）
2. 分片：按分类/字母/页码区间切，每片一个目录、一份输出
3. 每片跑完先落盘，全部跑完再合并（别边抓边合并，出错重来代价大）
4. 合并后校验行数、主键唯一性、空值率

### 6.2 分片模板

```bash
for cat in shoes bags hats; do
  zs crawl "https://shop.com/$cat" --item ".product" \
    --field "标题=.name::text" --field "价格=.price::text" \
    --field "分类=$cat" \
    --max-pages 500 --crawldir ".crawl_$cat" --out "out_$cat.csv"
  sleep 5
done
```

### 6.3 合并与校验

```python
import pandas as pd, glob
df = pd.concat([pd.read_csv(f) for f in glob.glob("out_*.csv")], ignore_index=True)
df = df.drop_duplicates(subset=["链接"])
print(len(df), df.isna().mean().round(3).to_dict())
df.to_csv("all.csv", index=False, encoding="utf-8-sig")
```

（没有 pandas 就用 csv 模块，逻辑一样。）

---

## 7. 网页 → Markdown（喂给模型 / 建知识库）

```bash
# 单篇
zs fetch "https://site.com/post/1" --extract markdown --out post1.md

# 整站
zs site2md "https://docs.site.com" --out-dir docs_md --max-pages 500 \
  --crawldir .crawl_docs --out index.csv
```

正文提取默认只取 `<body>` 并清掉脚本/样式/隐藏元素（防提示注入）。
只想取主体：`--css "main article"`。

适合：文档站、博客、帮助中心、Wiki。
不适合：纯 JS 单页应用（先 `--mode stealth` 试一页）。

---

## 8. 常见站点类型的起手式

| 类型 | 起手 | 注意 |
|---|---|---|
| 电商列表 | `scrape --item "li.product"` | 价格常分「现价/原价」，别抓串 |
| 电商详情 | `fetch --extract html` 先看 JSON-LD | 很多站把完整商品数据放 `<script type="application/ld+json">` |
| 招聘 | `crawl --follow "a.job-title"` | 职位页常要登录才看全 |
| 新闻/博客 | `site2md` 或 `crawl --to-markdown` | 正文用 `--css "article"` 更干净 |
| 论坛 | `crawl --item "div.post" --follow ".pagination a"` | 楼层要按顺序，用 `:nth-child` |
| 社交平台 | 官方 API / 接口 | 页面结构天天变，别硬爬 DOM |
| 政府公开数据 | 找「数据下载」链接 | 常常直接是 CSV/Excel，别爬网页 |
| 地图/点评 | 接口 + 坐标 | 列表页通常懒加载，必须滚动 |

---

## 9. 什么时候该停手

以下情况别死磕，如实告诉用户「这个抓不到，换方案」：

- 强 Cloudflare + 严格 IP 信誉，换了出口还是 403
- 数据在 App 私有接口里，带设备指纹/风控签名
- 需要短信验证/实名才能看
- 站点明确做了法律声明禁止抓取，且用户要商用
- 反爬成本 > 数据价值（比如一页只能抓 3 条，要抓 10 万页）

**替代方案**（按优先级）：
1. 官方 API / 开放数据
2. 付费数据服务
3. 人工抽样 + 估算
4. 换数据源

---

## 10. 命令行与 Python 混用

`zs.py` 里的函数可以直接 import 用：

```python
import sys
sys.path.insert(0, "/path/to/抓取域/tools")
import zs

args = type("A", (), dict(mode="auto", timeout=30, retries=2, proxy=None,
                          headers=None, cookies=None, save_cookies=None,
                          impersonate="chrome", solve_cloudflare=False,
                          wait_ms=0, wait_selector=".item", locale=None,
                          show_browser=False, block_images=True))()

resp, channel = zs.smart_fetch("https://site.com/list", args, item_selector=".item")
rows = [zs.extract_row(n, [zs.parse_field_spec("标题=h3::text")]) for n in resp.css(".item")]
zs.write_rows(rows, "out.csv")
```

但通常更简单的做法是：**用命令行抓原始数据，用 Python 做清洗和分析**。
两件事分开，出错好定位。
