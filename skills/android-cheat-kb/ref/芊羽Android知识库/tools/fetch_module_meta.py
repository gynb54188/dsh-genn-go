"""Resolve the current release tag of each module repository and write a lock file.

Every version quoted in 专题/Root模块库 must come from this lock. Entries that
cannot be resolved are recorded as unverified with the reason, never guessed.

Usage:
    python tools/fetch_module_meta.py                 # refresh the lock
    python tools/fetch_module_meta.py --check         # verify docs match the lock
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCK = ROOT / "专题" / "Root模块库" / "modules.lock.json"
TIMEOUT = 25
UA = {"User-Agent": "qianyu-kb/1.0", "Accept": "application/json"}


def _request(url: str, method: str = "GET") -> tuple[int, bytes, dict]:
    req = urllib.request.Request(url, method=method, headers=UA)
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            return resp.status, resp.read(65536), dict(resp.headers)
    except urllib.error.HTTPError as err:
        return err.code, b"", dict(err.headers or {})
    except Exception as err:  # noqa: BLE001 - network errors are recorded, not raised
        return 0, str(err).encode(), {}


def resolve_github(repo: str) -> dict:
    """Follow /releases/latest to read the tag from the redirect Location."""
    url = f"https://github.com/{repo}/releases/latest"

    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):  # noqa: D401
            return None

    opener = urllib.request.build_opener(NoRedirect)
    req = urllib.request.Request(url, headers=UA)
    try:
        with opener.open(req, timeout=TIMEOUT) as resp:
            body = resp.read(4096)
            status = resp.status
            headers = dict(resp.headers)
    except urllib.error.HTTPError as err:
        body = b""
        status = err.code
        headers = dict(err.headers or {})
    except Exception as err:  # noqa: BLE001
        return {"status": "error", "reason": str(err)[:120]}

    location = headers.get("Location", "")
    tag = location.rsplit("/tag/", 1)[-1] if "/tag/" in location else ""
    if status in (301, 302, 303, 307, 308) and tag:
        return {"status": "ok", "tag": tag}
    if status in (301, 302, 303, 307, 308):
        return {"status": "unverified", "reason": "no latest release"}
    if status == 404:
        return {"status": "unverified", "reason": "no release page"}
    return {"status": "unverified", "reason": f"http {status}"}


def resolve_gitlab(project: str) -> dict:
    quoted = project.replace("/", "%2F")
    status, body, _ = _request(
        f"https://gitlab.com/api/v4/projects/{quoted}/repository/tags?per_page=1"
    )
    if status != 200:
        return {"status": "unverified", "reason": f"http {status}"}
    try:
        tags = json.loads(body)
    except json.JSONDecodeError:
        return {"status": "unverified", "reason": "bad json"}
    if not tags:
        return {"status": "unverified", "reason": "no tags"}
    tag = tags[0]
    return {
        "status": "ok",
        "tag": tag["name"],
        "committed_at": tag.get("commit", {}).get("committed_date", ""),
    }


def resolve_github_tags_atom(repo: str) -> dict:
    """Fallback for repos without a "latest release": read the tags Atom feed."""
    status, body, _ = _request(f"https://github.com/{repo}/tags.atom")
    if status != 200:
        return {"status": "unverified", "reason": f"tags.atom http {status}"}
    text = body.decode("utf-8", "replace")
    match = re.search(
        r"<entry>.*?<updated>([^<]+)</updated>.*?<title>([^<]+)</title>",
        text,
        re.S,
    )
    if not match:
        return {"status": "unverified", "reason": "no tags"}
    return {"status": "ok", "tag": match.group(2).strip(), "committed_at": match.group(1)}


def resolve(entry: dict) -> dict:
    host = entry.get("host", "github")
    repo = entry["repo"]
    if host == "gitlab":
        result = resolve_gitlab(repo)
    else:
        result = resolve_github(repo)
        if result["status"] != "ok":
            fallback = resolve_github_tags_atom(repo)
            if fallback["status"] == "ok":
                fallback["source"] = "tags.atom"
                result = fallback
            else:
                result = {
                    "status": "unverified",
                    "reason": "no release and no tags; source-only repo",
                }
    result.update(
        {
            "name": entry["name"],
            "group": entry["group"],
            "repo": repo,
            "host": host,
            "checked_at": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        }
    )
    return result


def load_seed() -> list[dict]:
    seed = ROOT / "专题" / "Root模块库" / "modules.seed.json"
    if not seed.is_file():
        raise SystemExit(f"missing seed list: {seed}")
    return json.loads(seed.read_text(encoding="utf-8"))["modules"]


def refresh() -> int:
    modules = load_seed()
    results = []
    for entry in modules:
        record = resolve(entry)
        results.append(record)
        mark = "OK " if record["status"] == "ok" else "-- "
        print(f"{mark}{record['name']:<32} {record.get('tag') or record.get('reason', '')}")

    ok = sum(1 for item in results if item["status"] == "ok")
    payload = {
        "checked_at": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "total": len(results),
        "resolved": ok,
        "unverified": len(results) - ok,
        "modules": results,
    }
    LOCK.parent.mkdir(parents=True, exist_ok=True)
    LOCK.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nresolved {ok}/{len(results)} -> {LOCK.relative_to(ROOT)}")
    return 0 if ok else 1


def check() -> int:
    if not LOCK.is_file():
        raise SystemExit("lock file missing; run without --check first")
    lock = json.loads(LOCK.read_text(encoding="utf-8"))
    catalog = ROOT / "专题" / "Root模块库" / "README.md"
    if not catalog.is_file():
        print("no catalog yet; lock only")
        return 0

    text = catalog.read_text(encoding="utf-8")
    missing = []
    for item in lock["modules"]:
        if item["status"] != "ok":
            continue
        tag = item["tag"]
        if tag not in text:
            missing.append(f"{item['name']}: {tag}")

    if missing:
        print("catalog does not quote these locked versions:", file=sys.stderr)
        for line in missing:
            print(f"  {line}", file=sys.stderr)
        return 1
    print(f"catalog quotes all {lock['resolved']} resolved versions")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Resolve module versions into a lock file")
    parser.add_argument("--check", action="store_true", help="verify catalog against the lock")
    args = parser.parse_args()
    return check() if args.check else refresh()


if __name__ == "__main__":
    sys.exit(main())
