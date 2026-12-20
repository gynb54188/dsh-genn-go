"""Verify the topic index, local navigation, and pinned upstream bytes."""

from collections import Counter
from hashlib import sha1, sha256
from html.parser import HTMLParser
import json
from pathlib import Path, PurePosixPath
import re
import sys
from urllib.parse import unquote, urlsplit
from zipfile import ZipFile

from markdown_it import MarkdownIt

ROOT = Path(__file__).resolve().parents[1]
MARKDOWN = MarkdownIt("commonmark").enable("table")
LICENSE_MARKERS = {
    "Apache-2.0": b"Apache License",
    "GPL-3.0": b"GNU GENERAL PUBLIC LICENSE",
    "CC-BY-SA-4.0": b"Attribution-ShareAlike 4.0 International",
}
APATCH_DOCS = ROOT / "vendor" / "AndroidPatch" / "APatchDocs" / "docs"
KSU_DOCS = ROOT / "vendor" / "tiann" / "KernelSU" / "website" / "docs"
ONLINE_REFERENCE_FILES = {
    *(APATCH_DOCS / locale / "faq.md" for locale in ("", "zh_CN")),
    *(KSU_DOCS / locale / "guide" / name for locale in ("", "zh_CN")
      for name in ("how-to-build.md", "unofficially-support-devices.md")),
}
ROOT_VOLUMES = {
    "01-Magisk模块": 6,
    "02-KernelSU": 6,
    "03-LSPosed": 6,
    "04-WebUI": 6,
    "05-APatch": 6,
    "06-Alpha": 6,
    "07-跨框架": 4,
}
DETECTION_GUIDE = "专题/Root检测与对抗"
DETECTION_VOLUMES = {
    "01-检测面": 8,
    "02-规避手法": 10,
    "03-系统分区": 28,
    "03B-平台私有分区": 10,
    "04-Hook系统": 7,
    "05-注入与进程": 8,
    "06-设备标识": 8,
    "07-Bootloader与TEE": 8,
    "08-强校验与篡改": 8,
    "09-AVB与验证启动": 10,
    "10-OEM与ROM差异": 17,
    "11-隐藏Root": 10,
    "12-文件系统与目录": 15,
}
MODULE_LIBRARY = "专题/Root模块库"
MODULE_GROUPS = {"A": 27, "B": 26, "C": 17, "D": 10, "E": 16, "F": 10}
DEEP_DIVE_COUNT = 12
FRESHNESS_KEYS = ("**适用版本**", "**时效**", "**核对日期**")


class HtmlReferences(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []
        self.anchors = set()

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if anchor := attributes.get("id"):
            self.anchors.add(anchor)
        if tag == "a" and (link := attributes.get("href")):
            self.links.append(link)
        if tag == "img" and (link := attributes.get("src")):
            self.links.append(link)


def require(condition, problem):
    if not condition:
        raise ValueError(problem)


def read(path):
    return (ROOT / path).read_text(encoding="utf-8-sig")


def parse_document(text):
    html = HtmlReferences()
    env = {}
    tokens = MARKDOWN.parse(text, env)
    html.feed(MARKDOWN.renderer.render(tokens, MARKDOWN.options, env))
    html.close()
    suffixes = Counter()
    anchors = set(html.anchors)
    in_heading = False
    for token in tokens:
        if token.type == "heading_open":
            in_heading = True
        elif token.type == "heading_close":
            in_heading = False
        elif token.type == "inline" and in_heading:
            title = "".join(
                child.content for child in token.children
                if child.type in {"text", "code_inline", "image"}
            )
            if explicit := re.search(r"\s*\{#([\w-]+)\}\s*$", title):
                anchors.add(explicit.group(1))
                title = title[:explicit.start()]
            slug = re.sub(r"[^\w -]", "", title.lower()).replace(" ", "-")
            candidate = slug
            while candidate in anchors:
                suffixes[slug] += 1
                candidate = f"{slug}-{suffixes[slug]}"
            anchors.add(candidate)
    return html.links, anchors


def check_topics():
    ids = []
    for line in read("00-总索引.md").splitlines():
        match = re.match(r"^\|\s*([CA]\d{2})\s*\|", line)
        if match is None:
            continue
        topic_id = match.group(1)
        fields = [field.strip() for field in line.strip("|").split("|")]
        require(len(fields) == 5 and all(fields), f"Incomplete topic row: {topic_id}")
        urls, _ = parse_document(fields[3])
        require(any(url.startswith("https://") for url in urls), f"Missing source: {topic_id}")
        ids.append(topic_id)
    core = [f"C{i:02d}" for i in range(1, 13)]
    additional = [f"A{i:02d}" for i in range(1, 31)]
    require(ids == core + additional, "Expected C01-C12 followed by A01-A30, each once")
    print(f"PASS topics: {len(core)} core + {len(additional)} additional, each with a source")


def reference_path(document, path):
    if document.is_relative_to(APATCH_DOCS) and path.startswith("/"):
        destination = APATCH_DOCS / path.lstrip("/")
        if path == "/PButton.png":
            return APATCH_DOCS / "public" / "PButton.png"
        return destination.with_suffix(".md") if not destination.suffix else destination
    destination = (document.parent / path).resolve() if path else document
    if path and document.is_relative_to(KSU_DOCS) and not destination.suffix:
        return destination.with_suffix(".md")
    return destination


def check_links():
    paths = [*ROOT.glob("*.md"), ROOT / "llms.txt"]
    for folder in ("路线", "专题", "样例", "vendor"):
        paths.extend((ROOT / folder).rglob("*.md"))
    documents = {path: parse_document(read(path)) for path in sorted(paths)}
    outgoing = {path.relative_to(ROOT).as_posix(): set() for path in documents}
    checked = 0
    upstream_only = 0
    for path, (links, _) in documents.items():
        for link in links:
            address = urlsplit(link)
            if address.scheme or address.netloc:
                continue
            destination = reference_path(path, unquote(address.path)).resolve()
            if path.is_relative_to(ROOT / "vendor") and destination in ONLINE_REFERENCE_FILES:
                upstream_only += 1
                continue
            require(destination.is_relative_to(ROOT) and destination.exists(), f"{path}: broken link {link}")
            if address.fragment and destination in documents:
                fragment = unquote(address.fragment)
                require(fragment in documents[destination][1], f"{path}: missing anchor {link}")
            if address.path:
                outgoing[path.relative_to(ROOT).as_posix()].add(destination.relative_to(ROOT).as_posix())
            checked += 1
    print(f"PASS local links: {checked} occurrences across {len(documents)} documents")
    print(f"INFO upstream website navigation: {upstream_only} references to documented online-only pages")
    return outgoing


def check_upstreams():
    vendor = ROOT / "vendor"
    records = json.loads(read("vendor/upstreams.lock.json"))["repositories"]
    require(records, "No pinned upstreams found")
    expected = set()
    for record in records:
        repo = record["repo"]
        commit = record["commit"]
        require(re.fullmatch(r"[\w.-]+/[\w.-]+", repo), f"Invalid repository name: {repo}")
        require(re.fullmatch(r"[a-f0-9]{40}", commit), f"Invalid Git commit: {repo} {commit}")
        require(re.fullmatch(r"[a-f0-9]{64}", record["archive_sha256"]), f"Missing archive hash: {repo}")
        license_path = record["license_path"]
        require(any(item["path"] == license_path for item in record["files"]), f"Missing license: {repo}")
        for item in record["files"]:
            relative = PurePosixPath(repo) / item["path"]
            require(not relative.is_absolute() and ".." not in relative.parts, f"Invalid path: {relative}")
            path = vendor.joinpath(*relative.parts)
            require(path.resolve().is_relative_to(vendor) and path not in expected, f"Invalid or duplicate file: {path}")
            data = path.read_bytes()
            require(len(data) == item["bytes"], f"Wrong size: {path}")
            require(sha256(data).hexdigest() == item["sha256"], f"SHA-256 mismatch: {path}")
            git_header = f"blob {len(data)}\0".encode("ascii")
            require(sha1(git_header + data).hexdigest() == item["git_blob_sha1"], f"Git blob mismatch: {path}")
            if item["path"] == license_path:
                require(LICENSE_MARKERS[record["license"]] in data, f"Unexpected license text: {path}")
            expected.add(path)
    actual = {path for path in vendor.rglob("*") if path.is_file()}
    expected_with_index = expected | {vendor / "README.md", vendor / "upstreams.lock.json"}
    require(actual == expected_with_index, f"Unexpected vendor inventory: {sorted(actual ^ expected_with_index)}")
    print(f"PASS upstream integrity: {len(expected)} files, {len(records)} repository snapshots and their licenses")


def check_routes(outgoing):
    routes = {
        "路线/App开发.md": [
            "vendor/android/nowinandroid/docs/ArchitectureLearningJourney.md",
            "vendor/android/nowinandroid/docs/ModularizationLearningJourney.md",
            "vendor/android/skills/build-system/agp/agp-9-upgrade/SKILL.md",
            "vendor/android/skills/testing/testing-setup/SKILL.md",
            "vendor/android/skills/jetpack-compose/jetpack-compose-performance/SKILL.md",
        ],
        "路线/Magisk模块开发.md": ["vendor/topjohnwu/Magisk/docs/guides.md"],
        "路线/ADB与性能排查.md": ["vendor/android/skills/performance/anr-audit-and-fix/SKILL.md"],
    }
    for route, targets in routes.items():
        for entrypoint in ("README.md", "llms.txt"):
            require(route in outgoing[entrypoint], f"{entrypoint}: missing route {route}")
        for target in targets:
            require(target in outgoing[route], f"{route}: missing reference {target}")
    print("PASS Agent query: Compose App -> architecture, Gradle/AGP and tests")

    magisk = read("路线/Magisk模块开发.md")
    require(
        all(term in magisk for term in ("post-fs-data.sh", "service.sh", "late_start service", "#boot-scripts")),
        "Magisk route lacks boot script stages",
    )
    print("PASS Agent query: Magisk module -> post-fs-data.sh and service.sh stages")

    adb = read("路线/ADB与性能排查.md")
    require(
        all(term in adb for term in ("adb -s $deviceSerial logcat", "perfetto.dev/docs/quickstart/android-tracing", "<a id=\"perfetto\"></a>")),
        "ADB route lacks log capture or the Perfetto quickstart",
    )
    print("PASS Agent query: ADB troubleshooting -> selected-device logcat and Perfetto")


def check_root_guides(outgoing):
    root_guide = "专题/Root生态"
    index = f"{root_guide}/README.md"
    primary = ["README.md", "llms.txt", "00-总索引.md"]
    for entrypoint in primary:
        require(index in outgoing[entrypoint], f"{entrypoint}: Root index not linked")
    for name, count in ROOT_VOLUMES.items():
        folder = f"{root_guide}/{name}"
        volume = f"{folder}/README.md"
        require(volume in outgoing[index] and volume in outgoing["llms.txt"], f"Unindexed Root volume: {name}")
        files = sorted((ROOT / folder).glob("[0-9]*.md"))
        require(len(files) == count, f"{name}: expected {count} chapters")
        for number, chapter in enumerate(files, 1):
            qualified = chapter.relative_to(ROOT).as_posix()
            require(chapter.name.startswith(f"{number:02d}-") and qualified in outgoing[volume], f"Unindexed chapter: {qualified}")
            text = read(chapter)
            links, _ = parse_document(text)
            require(text.startswith("# ") and links, f"Missing title or references: {qualified}")
    count = sum(ROOT_VOLUMES.values())
    print(f"PASS Root guide: 6 primary volumes and 1 cross-framework volume, {count} indexed chapters")


def check_detection_guides(outgoing):
    guide = DETECTION_GUIDE
    index = f"{guide}/README.md"
    for entrypoint in ("README.md", "llms.txt", "00-总索引.md"):
        require(index in outgoing[entrypoint], f"{entrypoint}: Root detection index not linked")
    for name, count in DETECTION_VOLUMES.items():
        folder = f"{guide}/{name}"
        volume = f"{folder}/README.md"
        require(volume in outgoing[index], f"Unindexed detection volume: {name}")
        require(volume in outgoing["llms.txt"], f"{name}: volume missing from llms.txt")
        files = sorted((ROOT / folder).glob("[0-9]*.md"))
        require(len(files) == count, f"{name}: expected {count} chapters, found {len(files)}")
        for number, chapter in enumerate(files, 1):
            qualified = chapter.relative_to(ROOT).as_posix()
            require(
                chapter.name.startswith(f"{number:02d}-") and qualified in outgoing[volume],
                f"Unindexed chapter: {qualified}",
            )
            text = read(chapter)
            links, _ = parse_document(text)
            require(text.startswith("# ") and links, f"Missing title or references: {qualified}")
            require(
                "https://" in text or "](../" in text or "](./" in text,
                f"No primary or local source: {qualified}",
            )
            for key in FRESHNESS_KEYS:
                require(key in text, f"Missing freshness field {key}: {qualified}")
    total = sum(DETECTION_VOLUMES.values())
    print(
        f"PASS Root detection guide: {len(DETECTION_VOLUMES)} volumes, "
        f"{total} indexed chapters with freshness blocks"
    )


def check_module_library(outgoing):
    library = MODULE_LIBRARY
    index = f"{library}/README.md"
    for entrypoint in ("README.md", "llms.txt", "00-总索引.md"):
        require(index in outgoing[entrypoint], f"{entrypoint}: module library not linked")

    lock_path = ROOT / library / "modules.lock.json"
    require(lock_path.is_file(), "module lock missing")
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    catalog = read(index)

    groups = Counter(item["group"] for item in lock["modules"])
    require(dict(groups) == MODULE_GROUPS, f"Unexpected group counts: {dict(groups)}")
    require(lock["total"] == sum(MODULE_GROUPS.values()), "Lock total does not match groups")

    for item in lock["modules"]:
        require(item["name"] in catalog, f"Module missing from catalog: {item['name']}")
        require(f"`{item['repo']}`" in catalog, f"Repo missing from catalog: {item['repo']}")
        if item["status"] == "ok":
            require(item["tag"] in catalog, f"Version missing from catalog: {item['name']} {item['tag']}")

    deep = sorted((ROOT / library / "深挖").glob("[0-9]*.md"))
    require(len(deep) == DEEP_DIVE_COUNT, f"expected {DEEP_DIVE_COUNT} deep dives, found {len(deep)}")
    for number, chapter in enumerate(deep, 1):
        qualified = chapter.relative_to(ROOT).as_posix()
        require(chapter.name.startswith(f"{number:02d}-"), f"Deep dive numbering: {qualified}")
        require(qualified in outgoing[f"{library}/深挖/README.md"], f"Unindexed deep dive: {qualified}")
        text = read(chapter)
        require(text.startswith("# "), f"Missing title: {qualified}")
        for key in FRESHNESS_KEYS:
            require(key in text, f"Missing freshness field {key}: {qualified}")

    resolved = sum(1 for item in lock["modules"] if item["status"] == "ok")
    print(
        f"PASS module library: {lock['total']} entries ({resolved} resolved), "
        f"6 groups, {len(deep)} deep dives"
    )


def check_sample_artifacts():
    root = ROOT / "样例"
    source = root / "LSPosed作用域" / "module" / "META-INF" / "xposed"
    for role in ("module", "target", "control"):
        apk = root / "LSPosed作用域" / "产物" / f"scope-{role}.apk"
        with ZipFile(apk) as package:
            require(package.testzip() is None, f"Corrupted sample APK: {apk}")
            require(package.read("classes.dex").startswith(b"dex\n"), f"Missing DEX: {apk}")
            require("AndroidManifest.xml" in package.namelist(), f"Missing Manifest: {apk}")
            prefix = "META-INF/xposed/"
            metadata = {item for item in package.namelist() if item.startswith(prefix)}
            expected = {prefix + path.name: path.read_bytes() for path in source.iterdir()} if role == "module" else {}
            require(metadata == set(expected), f"Unexpected Xposed metadata: {apk}")
            for name, payload in expected.items():
                require(package.read(name) == payload, f"Incorrect Xposed entry {name}: {apk}")
    print("PASS sample APKs: three archives, DEX and Xposed scope metadata")


def main():
    check_topics()
    outgoing = check_links()
    check_upstreams()
    check_routes(outgoing)
    check_root_guides(outgoing)
    check_detection_guides(outgoing)
    check_module_library(outgoing)
    check_sample_artifacts()


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError) as error:
        print(f"FAIL {error}", file=sys.stderr)
        sys.exit(1)
