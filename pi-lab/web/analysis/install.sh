#!/usr/bin/env bash
# Linux x86_64 preview host. No package installation happens inside a job.
set -euo pipefail
cd "$(dirname "$0")"
test "$(uname -sm)" = 'Linux x86_64'
test -x /usr/bin/bwrap
test -x /usr/bin/prlimit
test -r /usr/lib/libseccomp.so.2
uv python install 3.12.16
target="$HOME/.local/share/pi-lab/analysis/packages"
mkdir -p "$target"
uv pip install --python 3.12.16 --only-binary :all: --require-hashes --target "$target" -r requirements.txt
node --input-type=module <<'JS'
import { sandbox, environment } from './sandbox.mjs'
const result = await sandbox({inputs:[],code:'import scipy, seaborn\nplt.plot([1,2])'})
if (!result.figures[0].png) throw Error('No test figure')
console.log('Analysis runtime ready',environment().python)
JS
