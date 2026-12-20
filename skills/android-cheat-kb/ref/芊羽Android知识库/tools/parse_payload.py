"""Parse an OTA payload.bin to list partition names and sizes.

Useful when no physical device is at hand: the payload of an official OTA
describes the exact partition set the ROM ships.

Usage:
    python tools/parse_payload.py payload.bin
    python tools/parse_payload.py payload.bin --json layout.json

Only the manifest is read; no partition data is extracted.
"""

from __future__ import annotations

import argparse
import json
import struct
import sys
from pathlib import Path

MAGIC = b"CrAU"
PARTITION_MAGIC = b"CrPy"  # not used for manifest-only parsing


def read_varint(buf: bytes, offset: int) -> tuple[int, int]:
    result = 0
    shift = 0
    while True:
        if offset >= len(buf):
            raise ValueError("truncated varint")
        byte = buf[offset]
        offset += 1
        result |= (byte & 0x7F) << shift
        if not byte & 0x80:
            return result, offset
        shift += 7
        if shift > 63:
            raise ValueError("varint too long")


def read_string(buf: bytes, offset: int) -> tuple[str, int]:
    length, offset = read_varint(buf, offset)
    raw = buf[offset : offset + length]
    if len(raw) != length:
        raise ValueError("truncated string")
    return raw.decode("utf-8", "replace"), offset + length


def skip_field(buf: bytes, offset: int, wire_type: int) -> int:
    if wire_type == 0:
        _, offset = read_varint(buf, offset)
        return offset
    if wire_type == 1:
        return offset + 8
    if wire_type == 2:
        length, offset = read_varint(buf, offset)
        return offset + length
    if wire_type == 5:
        return offset + 4
    raise ValueError(f"unsupported wire type {wire_type}")


def parse_manifest(buf: bytes) -> dict[str, dict]:
    partitions: dict[str, dict] = {}
    offset = 0
    while offset < len(buf):
        key, offset = read_varint(buf, offset)
        field, wire = key >> 3, key & 7
        if field == 13 and wire == 2:  # repeated PartitionUpdate partitions
            length, offset = read_varint(buf, offset)
            chunk = buf[offset : offset + length]
            offset += length
            name, size = parse_partition(chunk)
            if name:
                partitions[name] = {"name": name, "size_bytes": size}
        else:
            offset = skip_field(buf, offset, wire)
    return partitions


def parse_partition(buf: bytes) -> tuple[str | None, int]:
    name = None
    size = 0
    offset = 0
    while offset < len(buf):
        key, offset = read_varint(buf, offset)
        field, wire = key >> 3, key & 7
        if field == 1 and wire == 2:
            name, offset = read_string(buf, offset)
        elif field == 7 and wire == 0:
            size, offset = read_varint(buf, offset)
        else:
            offset = skip_field(buf, offset, wire)
    return name, size


def parse_payload(path: Path) -> dict:
    data = path.read_bytes()
    if data[:4] != MAGIC:
        raise SystemExit("not a payload.bin: missing CrAU magic")

    version, manifest_size = struct.unpack(">QQ", data[4:20])
    if version != 2:
        raise SystemExit(f"unsupported payload version {version}")

    manifest = data[20 : 20 + manifest_size]
    partitions = parse_manifest(manifest)

    return {
        "file": path.name,
        "payload_version": version,
        "manifest_size": manifest_size,
        "partition_count": len(partitions),
        "partitions": sorted(partitions.values(), key=lambda item: item["name"]),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="List partitions in an OTA payload.bin")
    parser.add_argument("payload", type=Path)
    parser.add_argument("--json", type=Path, help="write the result as JSON")
    args = parser.parse_args()

    if not args.payload.is_file():
        raise SystemExit(f"missing file: {args.payload}")

    result = parse_payload(args.payload)

    if args.json:
        args.json.write_text(
            json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        print(f"wrote {args.json}")

    print(f"partitions: {result['partition_count']}")
    for item in result["partitions"]:
        mb = item["size_bytes"] / 1024 / 1024
        print(f"  {item['name']:<28} {mb:10.1f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
