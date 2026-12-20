"""Exercise trust-anchor selection with temporary test-only certificates."""

from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

CONFIG = """\
[req]
distinguished_name = subject
[subject]
[ca]
basicConstraints = critical, CA:TRUE, pathlen:0
keyUsage = critical, keyCertSign, cRLSign
subjectKeyIdentifier = hash
[leaf]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always
"""


def invoke(openssl, directory, *args, check=True):
    result = subprocess.run(
        [openssl, *args], cwd=directory, capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=30, check=False,
    )
    if check and result.returncode:
        raise RuntimeError(f"openssl {args[0]} exited {result.returncode}: {result.stderr.strip()}")
    return result


def main():
    openssl = shutil.which("openssl")
    if openssl is None:
        raise RuntimeError("OpenSSL 3 is required on PATH")

    with TemporaryDirectory(prefix="qianyu-demo-attestation-") as temporary:
        directory = Path(temporary)
        (directory / "test.cnf").write_text(CONFIG, encoding="ascii", newline="\n")
        version = invoke(openssl, directory, "version").stdout.strip()
        if not version.startswith("OpenSSL 3."):
            raise RuntimeError(f"OpenSSL 3 is required on PATH, found {version}")
        print(version)

        for label, name in (("trusted", "Qianyu Lab CA"), ("other", "Qianyu Other Test CA")):
            invoke(
                openssl, directory, "req", "-config", "test.cnf", "-x509", "-newkey", "rsa:2048",
                "-noenc", "-sha256", "-subj", f"/CN={name}", "-days", "2", "-extensions", "ca",
                "-keyout", f"{label}.key", "-out", f"{label}.pem",
            )
        invoke(
            openssl, directory, "req", "-config", "test.cnf", "-new", "-newkey", "rsa:2048",
            "-noenc", "-sha256", "-subj", "/CN=Qianyu Lab Leaf", "-keyout", "leaf.key", "-out", "leaf.csr",
        )
        invoke(
            openssl, directory, "x509", "-req", "-in", "leaf.csr", "-CA", "trusted.pem",
            "-CAkey", "trusted.key", "-CAcreateserial", "-days", "1", "-sha256", "-extfile", "test.cnf",
            "-extensions", "leaf", "-out", "leaf.pem",
        )

        for root in ("trusted.pem", "other.pem"):
            args = ("verify", "-x509_strict", "-no-CApath", "-no-CAstore", "-CAfile", root, "leaf.pem")
            result = invoke(openssl, directory, *args, check=False)
            print(f"$ openssl {' '.join(args)}")
            print(f"stdout: {result.stdout.rstrip() or '(empty)'}")
            print(f"stderr: {result.stderr.rstrip() or '(empty)'}")
            print(f"exit: {result.returncode}")
            if root == "trusted.pem":
                expected = result.returncode == 0 and result.stdout.strip() == "leaf.pem: OK"
            else:
                expected = result.returncode != 0 and "error 20 at 0 depth" in result.stderr
            if not expected:
                raise RuntimeError(f"Unexpected certificate result for {root}")
    print("PASS trust-anchor selection (temporary synthetic certificates)")


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, subprocess.TimeoutExpired) as error:
        print(f"FAIL {error}", file=sys.stderr)
        sys.exit(1)
