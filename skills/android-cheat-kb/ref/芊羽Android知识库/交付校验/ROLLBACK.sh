#!/bin/sh
set -eu

# Resolve a Python 3 interpreter: $PYTHON, then python3, then python.
PYTHON_BIN="${PYTHON:-}"
if [ -z "$PYTHON_BIN" ]; then
    for candidate in python3 python; do
        if command -v "$candidate" >/dev/null 2>&1; then
            PYTHON_BIN="$candidate"
            break
        fi
    done
fi
if [ -z "$PYTHON_BIN" ]; then
    echo "No Python 3 interpreter found; set PYTHON to its path" >&2
    exit 1
fi

exec "$PYTHON_BIN" -X utf8 - "$0" "$@" <<'PYTHON'
from hashlib import sha256
from pathlib import Path
import sys
from tempfile import NamedTemporaryFile
from zipfile import ZipFile

if len(sys.argv) != 3:
    sys.exit('Usage: bash ROLLBACK.sh TARGET_ZIP_COPY')

script = Path(sys.argv[1]).resolve(strict=True)
original = script.parent.parent / '芊羽Android知识库.zip'
target_arg = Path(sys.argv[2])

if target_arg.is_symlink():
    sys.exit('Specify a regular ZIP copy')

target = target_arg.resolve(strict=True)
if target == original or not target.is_file():
    sys.exit('Specify a regular ZIP copy')

# The base archive is immutable and its hash is stable.
BASE_SHA256 = 'fa9a94287f9ac5da1b80098a98cd86734dad66d02c7eb516adc3d6c95003ee44'
original_data = original.read_bytes()
if sha256(original_data).hexdigest() != BASE_SHA256:
    sys.exit('Original ZIP SHA-256 mismatch')

# The delivered archive cannot pin its own hash from inside itself, so identify it
# by structure: a valid ZIP that contains the detection guide index.
try:
    with ZipFile(target) as archive:
        if archive.testzip() is not None:
            sys.exit('Target ZIP failed CRC check')
        names = set(archive.namelist())
except Exception as error:
    sys.exit(f'Target is not a readable ZIP: {error}')

marker = '芊羽Android知识库/专题/Root检测与对抗/README.md'
if marker not in names:
    sys.exit('Target ZIP does not look like the Root detection build')

with NamedTemporaryFile(prefix='.qianyu-restore-', dir=target.parent, delete=False) as file:
    pending = Path(file.name)
    file.write(original_data)

try:
    pending.replace(target)
finally:
    pending.unlink(missing_ok=True)

print('Restored SHA-256 ' + sha256(target.read_bytes()).hexdigest())
PYTHON
