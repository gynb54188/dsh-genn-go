"""Build, align and sign the three self-contained Android scope sample APKs."""

import argparse
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import os
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen
from zipfile import ZIP_DEFLATED, ZipFile

PROJECT = Path(__file__).resolve().parents[1]
SAMPLE = PROJECT / "样例" / "LSPosed作用域"
OUTPUT = SAMPLE / "产物"
MAVEN_ARTIFACTS = {
    "api": (
        "https://repo.maven.apache.org/maven2/io/github/libxposed/api/102.0.0/api-102.0.0.aar",
        "423484a6e1807e7a423c4b88fcd8176d104318259d91791877fed88fe91479d0",
    ),
    "annotations": (
        "https://dl.google.com/dl/android/maven2/androidx/annotation/annotation-jvm/1.9.1/annotation-jvm-1.9.1.jar",
        "1e343917ebf27ba96fe4dc52b1cad7fd32b738fbc6355bb6cd5b3b305d7212d0",
    ),
    "kotlin-stdlib": (
        "https://repo.maven.apache.org/maven2/org/jetbrains/kotlin/kotlin-stdlib/2.2.21/kotlin-stdlib-2.2.21.jar",
        "6558a3d233da56a20934b32159f9db5f86ed5816ef098f78a2c223dc6abb79dd",
    ),
}


def run(stage, args):
    command = list(map(str, args))
    result = subprocess.run(command, cwd=stage, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60)
    if result.returncode:
        raise RuntimeError(f"{Path(command[0]).name} exited {result.returncode}\n{result.stdout}{result.stderr}")
    if result.stderr.strip():
        print(result.stderr.strip(), file=sys.stderr)
    return result.stdout


def acquire(stage):
    for name, (url, digest) in MAVEN_ARTIFACTS.items():
        with urlopen(Request(url, headers={"User-Agent": "QianyuAndroidKB/2.0"}), timeout=30) as response:
            data = response.read()
        if sha256(data).hexdigest() != digest:
            raise ValueError(f"Dependency hash mismatch: {url}")
        print(f"Verified Maven {name}: {digest}", flush=True)
        if name == "api":
            with ZipFile(BytesIO(data)) as aar:
                data = aar.read("classes.jar")
        (stage / f"{name}.jar").write_bytes(data)


def build(stage, name, android_jar, sdk, signing_key):
    is_module = name == "module"
    source = stage / ("module-src" if is_module else "apps-src")
    build_dir = stage / name
    classes = build_dir / "classes"
    dex = build_dir / "dex"
    classes.mkdir(parents=True)
    dex.mkdir()
    suffix = ".exe" if os.name == "nt" else ""
    aapt2 = sdk / f"aapt2{suffix}"
    zipalign = sdk / f"zipalign{suffix}"
    d8 = sdk / "lib" / "d8.jar"
    signer = sdk / "lib" / "apksigner.jar"

    classpath = [android_jar]
    if is_module:
        classpath += [stage / "api.jar", stage / "annotations.jar", stage / "kotlin-stdlib.jar"]
    run(stage, ["javac", "--release", "17", "-encoding", "UTF-8", "-cp", os.pathsep.join(map(str, classpath)),
                "-d", classes, source / ("ScopeModule.java" if is_module else "MainActivity.java")])
    dex_command = ["java", "-cp", d8, "com.android.tools.r8.D8", "--min-api", 26, "--lib", android_jar, "--output", dex]
    if is_module:
        for jar in classpath[1:]:
            dex_command.extend(["--classpath", jar])
    run(stage, [*dex_command, *sorted(classes.rglob("*.class"))])

    manifest = (source if is_module else source / name) / "AndroidManifest.xml"
    unsigned = build_dir / "unsigned.apk"
    assets = []
    link_command = [aapt2, "link", "--manifest", manifest.relative_to(stage),
                    "-I", android_jar.relative_to(stage), "-o", unsigned.relative_to(stage)]
    if is_module:
        resources = build_dir / "res.zip"
        run(stage, [aapt2, "compile", "--dir", (source / "res").relative_to(stage),
                    "-o", resources.relative_to(stage)])
        link_command.append(resources.relative_to(stage))
        assets = sorted((source / "META-INF").rglob("*.*"))
    run(stage, link_command)
    with ZipFile(unsigned, "a", compression=ZIP_DEFLATED) as archive:
        archive.write(dex / "classes.dex", "classes.dex")
        for file in assets:
            archive.write(file, file.relative_to(source).as_posix())

    aligned = build_dir / "aligned.apk"
    signed = stage / f"scope-{name}.apk"
    run(stage, [zipalign, "-f", 4, unsigned.relative_to(stage), aligned.relative_to(stage)])
    run(stage, ["java", "-jar", signer, "sign", "--ks", signing_key, "--ks-key-alias", "scope-lab",
                "--ks-pass", "pass:android", "--key-pass", "pass:android", "--out", signed, aligned])
    run(stage, [zipalign, "-c", 4, signed.relative_to(stage)])
    verification = run(stage, ["java", "-jar", signer, "verify", "--verbose", "--print-certs", signed])
    print(f"$ apksigner verify --verbose --print-certs {signed.name}\n{verification.rstrip()}", flush=True)
    if "Verified using v2 scheme (APK Signature Scheme v2): true" not in verification:
        raise ValueError(f"Missing v2 signature for {signed.name}")
    manifest_details = run(stage, [aapt2, "dump", "badging", signed.relative_to(stage)])
    if f"package: name='org.qianyu.lab.{name}'" not in manifest_details:
        raise ValueError(f"Unexpected package name: {manifest_details.splitlines()[:1]}")
    with ZipFile(signed) as archive:
        if archive.testzip() is not None or not archive.read("classes.dex").startswith(b"dex\n"):
            raise ValueError(f"Missing DEX or invalid ZIP CRC in {signed.name}")
        if is_module:
            for file in assets:
                entry = file.relative_to(source).as_posix()
                if file.read_bytes() != archive.read(entry):
                    raise ValueError(f"Wrong contents for {entry}")
    return signed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--android-jar", type=Path, required=True)
    parser.add_argument("--build-tools", type=Path, required=True)
    args = parser.parse_args()
    android_jar = args.android_jar.resolve(strict=True)
    sdk = args.build_tools.resolve(strict=True)
    for executable in ("java", "javac", "keytool"):
        if shutil.which(executable) is None:
            raise ValueError(f"JDK executable missing: {executable}")

    OUTPUT.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="qianyu-xposed-") as temp:
        stage = Path(temp).resolve(strict=True)
        shutil.copyfile(android_jar, stage / "android.jar")
        shutil.copytree(SAMPLE / "module", stage / "module-src")
        shutil.copytree(SAMPLE / "apps", stage / "apps-src")
        acquire(stage)
        signing_key = stage / "scope-lab.p12"
        run(stage, ["keytool", "-J-Duser.language=en", "-J-Duser.country=US", "-genkeypair", "-keystore", signing_key, "-storetype", "PKCS12", "-storepass", "android",
                    "-keyalg", "RSA", "-keysize", 2048, "-validity", 3650, "-alias", "scope-lab", "-dname", "CN=Qianyu Scope Lab"])
        apks = [build(stage, name, stage / "android.jar", sdk, signing_key) for name in ("module", "target", "control")]
        with TemporaryDirectory(prefix="publish-", dir=OUTPUT) as publish_dir:
            for file in apks:
                shutil.copyfile(file, Path(publish_dir) / file.name)
            for file in apks:
                published = OUTPUT / file.name
                (Path(publish_dir) / file.name).replace(published)
                print(f"PASS {published.name} SHA-256 {sha256(published.read_bytes()).hexdigest()}", flush=True)


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as exc:
        print(f"FAIL {exc}", file=sys.stderr)
        sys.exit(1)
