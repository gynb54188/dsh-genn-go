# 选择器语法全集

目标：拿到 `--item` 和 `--field` 就能一次写对，不用来回试。

---

## 1. 三种写法，能力等价

```python
page.css(".quote .text::text")          # CSS + 取值伪元素（推荐）
page.xpath('//div[@class="quote"]//span[@class="text"]/text()')
page.find_all("span", class_="text")     # BeautifulSoup 风格
```

CSS 内部会被翻译成 XPath 执行，所以两者能力一样，区别只在写法。
**日常用 CSS**，遇到 CSS 表达不了的（比如「取父节点」「按位置选第 n 个文本节点」）再上 XPath。

---

## 2. 取值伪元素（这套引擎特有）

| 写法 | 结果 | 说明 |
|---|---|---|
| `.title::text` | 元素文本 | 只取直接文本，不含子元素文本 |
| `.title::attr(href)` | 属性值 | 任意属性名 |
| `.title::attr(data-id)` | 属性值 | 一样 |
| `.title` | 元素本身 | 工具层会转成纯文本；`|html` 取 HTML |
| `a::text` + 多个 | 每个 `a` 一条 | 用 `[]` 收全部 |

**伪元素必须放在选择器末尾**：

```text
.tags a::text        对
.tags a::text[]      错，报错 Got pseudo-element ::text not at the end
.tags a[]::text      对（[] 是工具层的多值标记，先被剥掉）
```

这条限制来自「CSS → XPath」的翻译方式：`::text` 会被翻译成末尾的 `text()`。

---

## 3. 元素节点 vs 文本节点（必须理解）

同一个 `.text`，两种取法结果不一样：

```python
el = page.css(".text")[0]
el.get()                    # '<span class="text">你好</span>'   ← 外层 HTML
el.text                     # '你好'                              ← 直接文本
el.get_all_text(strip=True) # '你好 副标题'                        ← 含所有子孙
el.html_content             # 内部 HTML

txt = page.css(".text::text")[0]
txt.get()                   # '你好'   ← 纯值
```

判定当前拿到的是哪一类：

```python
from lxml.html import HtmlElement
is_text_node = not isinstance(node._root, HtmlElement)
```

**在 `zs` 命令行里**：不写 `::text` 也能拿到纯文本（内部用 `get_all_text`），
但写 `::text` 更精确、更快。在**自己写 Python** 时，一定要写 `::text`，
否则存进 CSV 的是标签。

---

## 4. 常用模式速查

| 需求 | 选择器 |
|---|---|
| 所有 class 为 item 的 | `.item` |
| id | `#main` |
| 后代 | `article .title` |
| 直接子元素 | `ul > li` |
| 属性存在 | `a[target]` |
| 属性等于 | `a[rel="nofollow"]` |
| 属性开头 | `a[href^="/post/"]` |
| 属性结尾 | `img[src$=".jpg"]` |
| 属性包含 | `a[href*="tag"]` |
| 第 n 个 | `li:nth-child(2)` |
| 最后一个 | `li:last-child` |
| 排除 | `li:not(.ad)` |
| 包含某子元素 | `.card:has(.price)`（实测支持） |
| 文本手册含 | `.card:contains("现货")`（实测支持） |
| 多选择器并集 | `.price, .amount` |
| 表格第 3 列 | `tr td:nth-child(3)` |

---

## 5. XPath 补充（CSS 干不了的）

```python
page.xpath('//div[contains(@class,"item")]')
page.xpath('//a[starts-with(@href,"/p/")]')
page.xpath('//td[text()="价格"]/following-sibling::td[1]')   # 标签后面的值
page.xpath('//h2[contains(text(),"评论")]/ancestor::section[1]')  # 往上找容器
page.xpath('//span[@class="text"]/text()')
page.xpath('(//div[@class="item"])[position() <= 5]')
```

XPath 里取文本用 `/text()`，效果等同 CSS 的 `::text`。

---

## 6. 正则

```python
page.re(r"价格：\s*([\d.]+)")          # 所有匹配的组
page.re_first(r"(\d{4}-\d{2}-\d{2})")  # 第一个
page.find_by_regex(r"\d{11}")          # 找内容匹配正则的元素
```

适合从混杂文本里抠数字、日期、电话、ID。

---

## 7. 属性与结构遍历

```python
node.attrib                    # 属性字典（AttributesHandler，支持 node.attrib["href"]）
node.attrib.get("data-id")
node.parent                    # 父元素
node.children                  # 子元素列表
node.siblings                  # 兄弟
node.next / node.previous      # 相邻
node.path                      # 路径
node.tag                       # 标签名
node.has_class("active")
node.iterancestors()           # 祖先迭代
node.find_ancestor(lambda n: n.tag == "section")
```

`AttributesHandler` 的 key 做了归一化，`node.attrib.href` 和 `node.attrib["href"]` 都能用。

---

## 8. 自适应（网页改版不炸）

```python
from scrapling import Selector

# 第一次：保存特征
page = Selector(html, adaptive=True, url="https://site.com/list")
cards = page.css(".product-card", identifier="cards", auto_save=True)

# 网站改版后：按结构相似度重新找
page2 = Selector(html2, adaptive=True, url="https://site.com/list")
cards2 = page2.css(".product-card", identifier="cards", adaptive=True)
```

参数：

| 参数 | 作用 |
|---|---|
| `adaptive=True` | 构造时开总开关（关了所有 adaptive 参数无效） |
| `identifier` | 存取的键；不传就用选择器字符串 |
| `auto_save=True` | 匹配到就自动存特征（省掉手动 save） |
| `percentage` | 接受的最低相似度，默认 40（%） |

手动版：

```python
page.save(cards[0], "card")
page.retrieve("card")        # 取回存的字典
page.relocate(cards[0], percentage=40)   # 在当前页重新定位
```

存储位置：默认 SQLite（`storage_args={"storage_file": ..., "url": ...}` 可指定）。

**局限**：只看结构、不看语义；列表里结构相同的卡片会一起命中；
整站换框架时命中率下降，但通常还能靠 path/父节点救回来。

---

## 9. 调试技巧

```python
# 1. 这个元素的选择器怎么写？让它反推
el = page.css(".price")[0]
print(el.generate_css_selector())        # 简洁版
print(el.generate_full_css_selector())   # 带完整层级（稳定但长）
print(el.generate_xpath_selector())

# 2. 页面结构看不清？美化
print(page.prettify()[:3000])

# 3. 抓到的到底是不是我要的那版？看字节数和标题
print(len(response.body), response.css("title::text").get())

# 4. JS 站先确认内容在不在初始 HTML 里
"你要的关键词" in response.body.decode("utf-8", "ignore")
```

命令行侧：`zs probe URL --css ".item"` 会直接告诉你 HTTP 通道匹配几条、要不要上浏览器。

---

## 10. 现成模板（按站点类型抄）

### 电商列表

```text
--item  "li.product, .product-card"
--field "标题=.product-title::text, h3::text"
--field "价格=.price::text"
--field "原价=.price-original::text"
--field "链接=a::attr(href)"
--field "图片=img::attr(src)"
--field "评分=[class*=star]::attr(title)"
```

### 文章列表

```text
--item  "article, .post"
--field "标题=h2 a::text, h3 a::text"
--field "链接=h2 a::attr(href)"
--field "摘要=.excerpt::text, .summary::text"
--field "时间=time::attr(datetime), .date::text"
--field "作者=.author::text"
```

### 表格（把每行当一条）

```text
--item  "table tbody tr"
--field "名称=td:nth-child(1)::text"
--field "数量=td:nth-child(2)::text"
--field "单价=td:nth-child(3)::text"
```

### 分页

```text
--next "a.next::attr(href)"
--next "li.next a::attr(href)"
--next ".pagination a:contains('下一页')::attr(href)"
```

没有「下一页」按钮、只有页码时，用 `crawl` 限定 `--follow ".pagination a"`。

### JSON-LD（结构化数据，最省事）

```python
import json
blocks = page.css('script[type="application/ld+json"]::text').getall()
data = [json.loads(b) for b in blocks if b.strip()]
```

很多商城/文章页把完整商品信息放在这，比解析 DOM 稳。

---

## 11. 报错对照表

| 报错 | 原因 | 解法 |
|---|---|---|
| `Got pseudo-element ::text not at the end of a selector` | 伪元素在中间 | 挪到最后；`[]` 先剥掉 |
| `Invalid CSS selector` | 语法错（少了括号/引号） | 单独测一下 `page.css(sel)` |
| 匹配 0 条但页面有内容 | JS 渲染 / 选择器层级不对 | `probe --css` 验证；用 `:contains` 先定位再往下走 |
| 匹配到很多条但不是要的 | 选择器太宽 | 加父级限定或 `:has()` |
| 取到的全是 HTML 标签 | 用了 `get()` 没写 `::text` | 加 `::text` 或用 `get_all_text()` |
| 中文乱码 | 编码推断错 | `Selector(content, encoding="gbk")` 手动指定 |
| `lxml` 解析报错 | HTML 太畸形 | 已经 `recover=True`；还不行就先清洗字符串 |
