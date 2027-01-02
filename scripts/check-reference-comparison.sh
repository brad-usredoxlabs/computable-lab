#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
(
  cd server
  CL_COMPARISON_SCRIPTED=1 CL_COMPARISON_OUTPUT="$tmp/rows.json" node_modules/.bin/vitest run --minWorkers=1 --maxWorkers=2 src/comparison src/compiler/bundles.test.ts src/api/routes/cll-reads.test.ts src/cll/registeredWrites.test.ts
)
PI_LAB_PI_BIN="${PI_LAB_PI_BIN:-$PWD/pi-lab/web/node_modules/.bin/pi}" node --test pi-lab/test/*.test.js pi-lab/web/*.test.mjs
if [[ -n "${CL_VITE_URL:-}" ]]; then
  node app/scripts/check-comparison.mjs "$tmp/rows.json" "$CL_VITE_URL"
fi
if [[ "${CL_COMPARISON_LIVE:-}" == 1 ]]; then
  (cd server && CL_COMPARISON_SCRIPTED=0 node_modules/.bin/vitest run src/comparison/live.test.ts)
fi
