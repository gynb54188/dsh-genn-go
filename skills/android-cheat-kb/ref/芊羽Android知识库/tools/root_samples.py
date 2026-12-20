"""Build and test the small module ZIP samples without an Android device."""

import argparse
from hashlib import sha256
from html.parser import HTMLParser
from io import BytesIO
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

PROJECT = Path(__file__).resolve().parents[1]
SAMPLES = PROJECT / "样例" / "Root模块"
OUTPUT = SAMPLES / "产物"
FILES = {
    "lifecycle": ("qianyu_lab_status", {"module.prop", "skip_mount", "service.sh", "action.sh"}),
    "webui": ("qianyu_lab_webui", {"module.prop", "skip_mount", "webroot/index.html", "webroot/style.css", "webroot/app.js"}),
}


class Assets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.references = []
        self.csp = ""

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "script":
            self.references.append(values.get("src"))
        if tag == "link" and values.get("rel") == "stylesheet":
            self.references.append(values.get("href"))
        if tag == "meta" and values.get("http-equiv") == "Content-Security-Policy":
            self.csp = values.get("content", "")


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def check_package(payload, name, expected):
    with ZipFile(BytesIO(payload)) as archive:
        require(set(archive.namelist()) == expected and len(archive.namelist()) == len(expected), f"Wrong entries for {name}")
        require(archive.testzip() is None, f"Bad CRC for {name}")
        for filename in archive.namelist():
            data = archive.read(filename)
            require(b"\r" not in data and not data.startswith(b"\xef\xbb\xbf"), f"Expected UTF-8 LF in {filename}")
            data.decode("utf-8")
        props = dict(line.split("=", 1) for line in archive.read("module.prop").decode().splitlines())
        require(props.get("id") == name and props.get("versionCode", "").isdigit(), f"Bad module.prop for {name}")
        if "webroot/index.html" in expected:
            parser = Assets()
            parser.feed(archive.read("webroot/index.html").decode())
            require(sorted(parser.references) == ["app.js", "style.css"], "WebUI must use the expected local assets")
            require("default-src 'none'" in parser.csp, "WebUI Content Security Policy missing")
            for filename in parser.references:
                require(f"webroot/{filename}" in expected, f"Missing WebUI asset {filename}")


def package(source, name, expected):
    folder = SAMPLES / source
    located = {path.relative_to(folder).as_posix() for path in folder.rglob("*") if path.is_file()}
    require(located == expected, f"Unexpected files in {folder}: {sorted(located ^ expected)}")
    output = BytesIO()
    with ZipFile(output, "w") as archive:
        for relative in sorted(expected):
            member = ZipInfo(relative)
            member.create_system = 3
            permissions = 0o100755 if relative.endswith(".sh") else 0o100644
            member.external_attr = permissions << 16
            archive.writestr(member, (folder / relative).read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)
    payload = output.getvalue()
    check_package(payload, name, expected)
    return payload


def verify_packages(write):
    payloads = {}
    for source, (name, expected) in FILES.items():
        payload = package(source, name, expected)
        require(payload == package(source, name, expected), f"Non-reproducible ZIP for {name}")
        payloads[name] = payload
    if write:
        OUTPUT.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(prefix="qianyu-module-", dir=OUTPUT) as temp:
            staging = Path(temp).resolve(strict=True)
            require(staging.parent == OUTPUT.resolve(), f"Unexpected staging path {staging}")
            for name, payload in payloads.items():
                path = staging / f"{name}.zip"
                path.write_bytes(payload)
                path.replace(OUTPUT / path.name)
    for name, payload in payloads.items():
        published = OUTPUT / f"{name}.zip"
        require(published.read_bytes() == payload, f"Published ZIP differs from sources: {published}")
        print(f"PASS {published.name}: reproducible ZIP, SHA-256 {sha256(payload).hexdigest()}")


def select_shell(explicit):
    if explicit:
        return str(explicit.resolve(strict=True))
    if os.name != "nt":
        return "/bin/sh"
    git = shutil.which("git")
    if git is None:
        raise ValueError("Install Git for Windows or provide --shell")
    return str((Path(git).parents[1] / "bin" / "bash.exe").resolve(strict=True))


def test_lifecycle(shell):
    with TemporaryDirectory(prefix="qianyu-root-tests-") as temp:
        module = Path(temp).resolve(strict=True) / "module with spaces"
        shutil.copytree(SAMPLES / "lifecycle", module)
        status_file = module / "lab-status.txt"

        def check(label, script, expected, stdout="", stderr=""):
            command = [shell, f"./{script}"]
            result = subprocess.run(command, cwd=module, capture_output=True, text=True, encoding="utf-8", timeout=20)
            print(f"{label}: {script} exit={result.returncode} stdout={result.stdout!r} stderr={result.stderr!r}", flush=True)
            require((result.returncode, result.stdout, result.stderr) == (expected, stdout, stderr), f"Unexpected {label} result")

        check("BASELINE", "action.sh", 3, "status=waiting\n")
        check("MODIFIED first write", "service.sh", 0, "service wrote status=ready\n")
        check("MODIFIED repeat write", "service.sh", 0, "service wrote status=ready\n")
        check("MODIFIED read", "action.sh", 0, "status=ready\n")
        status_file.write_bytes(b"status=invalid\n")
        check("INVALID", "action.sh", 4, stderr="invalid module status\n")
        status_file.unlink()
        check("RESTORED", "action.sh", 3, "status=waiting\n")
        require(not list(module.glob(".lab-status.*")), "Temporary state remains")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["build", "test", "verify"])
    parser.add_argument("--shell", type=Path, help="Path to a POSIX-compatible shell")
    args = parser.parse_args()
    if args.command == "test":
        test_lifecycle(select_shell(args.shell))
        subprocess.run(["node", "--test", "webui.test.cjs"], cwd=SAMPLES, check=True, timeout=30)
    else:
        verify_packages(write=args.command == "build")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        print(f"FAIL {exc}", file=sys.stderr)
        sys.exit(1)
