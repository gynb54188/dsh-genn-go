"""Remove duplicated freshness blocks left by manual + scripted stamping."""

from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
GUIDE = ROOT / "专题" / "Root检测与对抗"
MARKER = "<!-- freshness -->"


def dedupe(text: str) -> str:
    lines = text.splitlines()
    out: list[str] = []
    seen_marker = False
    for line in lines:
        if line.strip() == MARKER:
            if seen_marker:
                continue
            seen_marker = True
            out.append(line)
            continue
        if line.startswith("> **适用版本**") and seen_marker:
            # Drop a repeated version line that is not the first one.
            previous = [item for item in out if item.startswith("> **适用版本**")]
            if len(previous) >= 1:
                continue
        out.append(line)
    return "\n".join(out) + "\n"


def main() -> int:
    changed = 0
    for path in sorted(GUIDE.rglob("[0-9]*.md")):
        text = path.read_text(encoding="utf-8")
        cleaned = dedupe(text)
        if cleaned != text:
            path.write_text(cleaned, encoding="utf-8")
            changed += 1
    print(f"deduped {changed} chapters")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
