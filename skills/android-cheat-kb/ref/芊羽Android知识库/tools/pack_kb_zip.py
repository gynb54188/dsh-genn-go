"""Repack the knowledge base into the delivery ZIP with fixed metadata.

Entry order, timestamps and permissions are pinned so the same working tree
always yields the same SHA-256.
"""

from hashlib import sha256
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE_ROOT = "芊羽Android知识库"
OUTPUT = ROOT / "芊羽Android知识库-Root专题版.zip"
# Only the delivery archives at the top level are excluded; sample module ZIPs
# under 样例/ are part of the knowledge base and must be packaged.
EXCLUDED = {"芊羽Android知识库.zip", "芊羽Android知识库-Root专题版.zip"}


def entries():
    for path in sorted(ROOT.rglob("*"), key=lambda item: item.as_posix()):
        if not path.is_file():
            continue
        relative = path.relative_to(ROOT)
        if relative.as_posix() in EXCLUDED:
            continue
        # Skip the Git object store itself; keep .gitattributes and .github/.
        if relative.parts[0] == ".git":
            continue
        yield path, f"{ARCHIVE_ROOT}/{relative.as_posix()}"


def build():
    with ZipFile(OUTPUT, "w", ZIP_DEFLATED, compresslevel=9) as archive:
        for path, name in entries():
            info = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, path.read_bytes())

    with ZipFile(OUTPUT) as archive:
        bad = archive.testzip()
        if bad is not None:
            raise SystemExit(f"CRC failure: {bad}")
        count = len(archive.namelist())

    digest = sha256(OUTPUT.read_bytes()).hexdigest()
    print(f"files={count}")
    print(f"sha256={digest}")
    print(f"bytes={OUTPUT.stat().st_size}")


if __name__ == "__main__":
    build()
