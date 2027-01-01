#!/usr/bin/env bash
# Protocol full-UI walkthrough browser-verification stack (PRIVATE, task-scoped).
#
# WHY THIS EXISTS: the full-UI protocol lifecycle e2e
# (app/e2e/protocol-full-ui-walkthrough.spec.ts) needs an isolated preview so it
# never touches the live :5174/:3001 data or any shared service. Like
# scripts/golden-lifecycle-private-stack.sh it starts its own backend and
# frontend on its own free ports with its own disposable data dir, and it NEVER
# signals :3001/:5174/:3192/:5193 and never restarts any systemd unit.
#
# Unlike the golden stack this one NEEDS a live `ai:` profile block: stages (b)
# and (c) drive the REAL source-extraction and semantic-draft seams, which are
# model-backed by design (server.ts refuses to fake them). The block is COPIED
# AT RUNTIME from an existing machine runtime config (default: the 5174 runtime
# config) into this stack's chmod-600 .run/ config — no key is ever committed
# to the repository (CLAUDE.md "The Hard Boundary"). Override the source with
# PROTOCOL_FULL_UI_AI_CONFIG=/path/to/config.yaml.
#
#   usage: scripts/protocol-full-ui-private-stack.sh start|stop|status
#
# Ports: backend 3223, frontend 5223 (http://127.0.0.1:5223).
#
# PER-RUN ISOLATION: every path/port below is an env override with the values
# above as defaults, so a verification run can coexist with the acceptance
# workflow's own run of the same stack (both otherwise stop/wipe/restart the
# SAME ports and data dir and kill each other — the check-3-2 / attempt-13
# collision). Defaults are unchanged, so the workflow and reviewers keep the
# :3223/:5223 stack:
#   PROTOCOL_FULL_UI_BPORT / PROTOCOL_FULL_UI_FPORT   backend/frontend ports
#   PROTOCOL_FULL_UI_DATA_DIR                         disposable data root
#   PROTOCOL_FULL_UI_RUN_DIR                          .run dir (logs, pids, config)
set -uo pipefail

WT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="${PROTOCOL_FULL_UI_RUN_DIR:-$WT/.run/protocol-full-ui}"
BPORT="${PROTOCOL_FULL_UI_BPORT:-3223}"
FPORT="${PROTOCOL_FULL_UI_FPORT:-5223}"
DATA_DIR="${PROTOCOL_FULL_UI_DATA_DIR:-/home/brad/.local/state/computable-lab-protocol-full-ui/data}"
CFG="$RUN/config.yaml"
# Runtime config whose `ai:` block this stack borrows at start time (read-only).
AI_CONFIG_SRC="${PROTOCOL_FULL_UI_AI_CONFIG:-/home/brad/.local/state/computable-runtime/5174.yaml}"

_pid_alive() { [[ -n "${1:-}" ]] && kill -0 "$1" 2>/dev/null; }
_port_listening() { ss -ltn 2>/dev/null | grep -q ":$1 "; }
_kill_pidfile() {
  local f="$1"
  if [[ -f "$f" ]]; then
    local p; p="$(cat "$f" 2>/dev/null || true)"
    if _pid_alive "$p"; then kill "$p" 2>/dev/null || true; sleep 1; _pid_alive "$p" && kill -9 "$p" 2>/dev/null || true; fi
    rm -f "$f"
  fi
}
# Only OUR ports (3223/5223) — never a pattern that could reach a product stack.
_kill_port() {
  local port="$1"
  if command -v lsof >/dev/null 2>&1; then
    for p in $(lsof -ti tcp:"$port" -sTCP:LISTEN 2>/dev/null || true); do _pid_alive "$p" && kill -9 "$p" 2>/dev/null || true; done
  fi
}

write_config() {
  mkdir -p "$RUN" "$DATA_DIR"
  chmod 700 "$RUN"
  cat > "$CFG" <<YAML
server:
  port: $BPORT
  host: 127.0.0.1
  logLevel: info
  dataDir: $DATA_DIR
  workspaceDir: $DATA_DIR/workspaces
  cors:
    enabled: true
    origins:
    - '*'
schemas:
  source: bundled
  bundledDir: ./schema
repositories:
- default: true
  mode: embedded-git
  id: protocol-full-ui
  namespace:
    baseUri: 'http://usredoxlabs.com/records/'
    prefix: redoxlabs
  sync:
    mode: manual
    autoCommit: true
    autoPush: false
  records:
    directory: records
  git:
    url: ''
    branch: main
    auth:
      type: none
lab:
  policyBundleId: POL-REGULATED
  materialTracking:
    mode: relaxed
    allowAdHocEventInstances: true
transactions:
  publicationMode: enabled
YAML
  chmod 600 "$CFG"
  # Borrow the machine's live AI profile block (read-only) so the REAL
  # extraction/draft seams run. Refuse to start silently model-less: the e2e
  # would fail deep inside stage (b) instead of here.
  if [[ ! -f "$AI_CONFIG_SRC" ]]; then
    echo "protocol-full-ui private stack: AI config source not found: $AI_CONFIG_SRC" >&2
    echo "  (set PROTOCOL_FULL_UI_AI_CONFIG to a runtime config with an 'ai:' block)" >&2
    return 1
  fi
  if ! python3 - "$AI_CONFIG_SRC" "$CFG" <<'PY'
import sys, yaml
src, dst = sys.argv[1], sys.argv[2]
ai = yaml.safe_load(open(src)).get("ai")
if not ai or not ai.get("profiles"):
    sys.exit("AI config source has no 'ai.profiles' block: " + src)
with open(dst, "a") as out:
    out.write("ai:\n")
    out.write(yaml.safe_dump({"ai": ai}, default_flow_style=False, sort_keys=False)[3:])
PY
  then
    echo "protocol-full-ui private stack: could not copy the ai: block from $AI_CONFIG_SRC" >&2
    return 1
  fi
}

start() {
  # Fail fast instead of orphaning a second stack: the e2e owns the lifecycle
  # (stop -> seed -> start) and reviewers use the same script.
  if _port_listening "$BPORT" || _port_listening "$FPORT"; then
    echo "protocol-full-ui private stack: port(s) $BPORT/$FPORT already in use — run 'stop' first" >&2
    return 1
  fi
  write_config
  ( cd "$WT/server" && APP_BASE_PATH=.. PORT="$BPORT" HOST=127.0.0.1 \
      CONFIG_PATH="$CFG" \
      setsid nohup npx tsx src/server.ts > "$RUN/backend.log" 2>&1 9>&- & echo $! > "$RUN/backend.pid" )
  ( cd "$WT/app" && VITE_API_PROXY="http://localhost:$BPORT" \
      setsid nohup npx vite --host 127.0.0.1 --port "$FPORT" > "$RUN/frontend.log" 2>&1 9>&- & echo $! > "$RUN/frontend.pid" )
  echo "protocol-full-ui private stack starting: backend :$BPORT, frontend :$FPORT (data $DATA_DIR)"
  for i in $(seq 1 240); do
    code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$BPORT/api/schemas" 2>/dev/null || echo 000)"
    if [[ "$code" == "200" ]]; then
      web="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$FPORT/" 2>/dev/null || echo 000)"
      echo "protocol-full-ui private backend READY (http $code) after ${i}s; frontend http $web"
      return 0
    fi
    sleep 1
  done
  echo "protocol-full-ui private backend did NOT become ready in 240s — see $RUN/backend.log" >&2
  return 1
}

stop() {
  _kill_pidfile "$RUN/frontend.pid"
  _kill_pidfile "$RUN/backend.pid"
  _kill_port "$BPORT"; _kill_port "$FPORT"
  # The listener pid can differ from the pidfile pid (npx wrappers, setsid
  # session leaders), so keep re-killing whatever holds our ports until they
  # are actually free. Bounded: only THIS run's own BPORT/FPORT.
  for _ in $(seq 1 20); do
    _port_listening "$BPORT" || _port_listening "$FPORT" || break
    _kill_port "$BPORT"; _kill_port "$FPORT"
    sleep 0.5
  done
  echo "protocol-full-ui private stack stopped (ports $BPORT/$FPORT)"
}

status() {
  printf 'backend :%s http=%s\n' "$BPORT" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$BPORT/api/schemas" 2>/dev/null || echo 000)"
  printf 'frontend:%s http=%s\n' "$FPORT" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$FPORT/" 2>/dev/null || echo 000)"
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  status) status ;;
  *) echo "usage: $0 start|stop|status" >&2; exit 2 ;;
esac