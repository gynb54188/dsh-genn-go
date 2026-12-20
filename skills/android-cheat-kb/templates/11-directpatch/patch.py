#!/usr/bin/env python3
"""直装重打包脚本骨架：合并 split → 注入 so → 对齐 → 签名 → 校验。

用法：
    python tools/directpatch.py --apk base.apk --split split_config.arm64_v8a.apk \
        --lib libcheat.so --ks my.keystore --ks-pass pass:xxxx --out out/

依赖：apktool、apksigner、zipalign、java（在 PATH 中）
"""
import argparse
import os
import shutil
import subprocess
import sys


def run(cmd, **kw):
    print("+", " ".join(cmd))
    r = subprocess.run(cmd, capture_output=True, text=True, **kw)
    if r.returncode != 0:
        print(r.stdout)
        print(r.stderr, file=sys.stderr)
        raise SystemExit(f"命令失败：{cmd[0]}")
    return r.stdout


def check_tools():
    for t in ("apktool", "apksigner", "zipalign", "java"):
        if shutil.which(t) is None:
            raise SystemExit(f"缺少工具：{t}")


def decode(apk, workdir):
    out = os.path.join(workdir, "src")
    run(["apktool", "d", "-f", apk, "-o", out])
    return out


def inject_lib(src, lib, abi="arm64-v8a"):
    dst_dir = os.path.join(src, "lib", abi)
    os.makedirs(dst_dir, exist_ok=True)
    dst = os.path.join(dst_dir, os.path.basename(lib))
    shutil.copy2(lib, dst)
    print(f"注入 {dst}")
    return dst


def inject_smali_load(src, libname):
    """在 Application 子类 attachBaseContext 里插 System.loadLibrary。
    这里只做定位与提示，实际替换需按 smali 语法精确插入。"""
    app_smali = None
    for dirpath, _, files in os.walk(src):
        for f in files:
            if f.endswith(".smali"):
                p = os.path.join(dirpath, f)
                with open(p, encoding="utf-8", errors="ignore") as fh:
                    txt = fh.read()
                if "Landroid/app/Application;" in txt and "attachBaseContext" in txt:
                    app_smali = p
                    break
        if app_smali:
            break
    if not app_smali:
        print("未找到 Application.attachBaseContext，改用 so 依赖注入方案（见 launch/06 §2.2）")
        return None
    print(f"找到加载点：{app_smali}")
    print(f"需插入：const-string v0, \"{libname}\" ; invoke-static {{v0}}, "
          f"Ljava/lang/System;->loadLibrary(Ljava/lang/String;)V")
    return app_smali


def build(src, out_apk):
    run(["apktool", "b", src, "-o", out_apk])


def align(in_apk, out_apk):
    run(["zipalign", "-p", "-f", "4", in_apk, out_apk])


def sign(in_apk, out_apk, ks, ks_pass, alias):
    run(["apksigner", "sign", "--ks", ks, "--ks-pass", ks_pass,
         "--ks-key-alias", alias, "--out", out_apk, in_apk])


def verify(apk):
    out = run(["apksigner", "verify", "-v", apk])
    print(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apk", required=True)
    ap.add_argument("--split", action="append", default=[])
    ap.add_argument("--lib", required=True)
    ap.add_argument("--ks", required=True)
    ap.add_argument("--ks-pass", default="pass:changeit")
    ap.add_argument("--alias", default="kb")
    ap.add_argument("--out", default="out")
    ap.add_argument("--libname", default="cheat")
    args = ap.parse_args()

    check_tools()
    os.makedirs(args.out, exist_ok=True)

    # 1) 合并 split（APKEditor 更适合，这里给出 apktool 单包流程）
    if args.split:
        print("注意：多 split 建议先用 APKEditor 合并：")
        print("  java -jar APKEditor.jar m -i base.apk -o merged.apk")
        for s in args.split:
            print(f"  split: {s}")

    src = decode(args.apk, args.out)
    inject_lib(src, args.lib)
    inject_smali_load(src, args.libname)

    raw = os.path.join(args.out, "raw.apk")
    build(src, raw)

    aligned = os.path.join(args.out, "aligned.apk")
    align(raw, aligned)

    signed = os.path.join(args.out, "signed.apk")
    sign(aligned, signed, args.ks, args.ks_pass, args.alias)
    verify(signed)
    print(f"完成：{signed}")


if __name__ == "__main__":
    main()
