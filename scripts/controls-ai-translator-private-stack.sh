#!/usr/bin/env bash
# Controls Plan 3 coder self-verification stack (AI control translator proof).
#
# WHY THIS EXISTS: the shared stacks (:3001/:5174 and the :3215/:3216 fixture
# stacks) are owned by other work and must never be signalled by this task.
# This script starts a PRIVATE, coder-owned stack on its own free ports with
# its own disposable data dir, modeled on scripts/w211-private-stack.sh. It
# NEVER signals :5174/:3001/:3215/:3216 and never kills a process it did not
# start.
#
#   usage: scripts/controls-ai-translator-private-stack.sh start|stop|status
#
# Ports: backend 3217, frontend 5217 (verified free at dispatch time).
#
# Translator inference boundary: the AI control translator consumes an
# injected ControlProposalPort. The production-default port is the
# DECLARATIVE phrase mapping in config/controls/control-translation.yaml
# (data, never a baked-in mock). A private stack may declare its own
# controlled mapping via CONTROL_TRANSLATION_POLICY_PATH; this stack writes a
# stack-local copy of that mapping data under its run dir and points the
# backend at it, so the e2e proof depends only on declared data.
set -uo pipefail

WT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$HOME/.local/state/cl-controls-translator"
BPORT=3217
FPORT=5217
STATE_DIR="$HOME/.local/state/cl-controls-translator-stack"
FIXTURE_DIR="$STATE_DIR/fixture"
DATA_DIR="$STATE_DIR/data"
CFG="$FIXTURE_DIR/config.yaml"
POLICY="$RUN/control-translation.yaml"

NODE_BIN=/home/brad/.local/share/mise/installs/node/26.13.1/bin
export PATH="$NODE_BIN:/home/brad/.local/bin:/usr/local/bin:/usr/bin:/bin"

_pid_alive() { [[ -n "${1:-}" ]] && kill -0 "$1" 2>/dev/null; }
_kill_pidfile() {
  local f="$1"
  if [[ -f "$f" ]]; then
    local p; p="$(cat "$f" 2>/dev/null || true)"
    if _pid_alive "$p"; then kill "$p" 2>/dev/null || true; sleep 1; _pid_alive "$p" && kill -9 "$p" 2>/dev/null || true; fi
    rm -f "$f"
  fi
}
# Only OUR ports (3217/5217) — never a pattern that could reach a shared stack.
_kill_port() {
  local port="$1"
  if command -v lsof >/dev/null 2>&1; then
    for p in $(lsof -ti tcp:"$port" -sTCP:LISTEN 2>/dev/null || true); do _pid_alive "$p" && kill -9 "$p" 2>/dev/null || true; done
  fi
}

write_config() {
  mkdir -p "$RUN" "$FIXTURE_DIR" "$DATA_DIR" "$FIXTURE_DIR/records"
  # The server resolves schema/ + records/ under APP_BASE_PATH; the schema
  # tree is a symlink to the worktree (like the Plan 1/2 fixture stacks).
  ln -sfn "$WT/schema" "$FIXTURE_DIR/schema"
  cat > "$CFG" <<YAML
server:
  port: $BPORT
  host: 127.0.0.1
  logLevel: info
  dataDir: $DATA_DIR
YAML
  # Stack-local declared translator mapping (DATA). Copied from the repo's
  # declarative policy so the e2e proof reads declared data only.
  cp "$WT/config/controls/control-translation.yaml" "$POLICY"
}

start() {
  write_config
  ( cd "$WT/server" && APP_BASE_PATH="$FIXTURE_DIR" PORT="$BPORT" HOST=127.0.0.1 \
      CONFIG_PATH="$CFG" CONTROL_TRANSLATION_POLICY_PATH="$POLICY" \
      setsid nohup npx tsx src/server.ts > "$RUN/backend.log" 2>&1 9>&- & echo $! > "$RUN/backend.pid" )
  ( cd "$WT/app" && VITE_API_PROXY="http://127.0.0.1:$BPORT" \
      setsid nohup npx vite --host 127.0.0.1 --port "$FPORT" --strictPort > "$RUN/frontend.log" 2>&1 9>&- & echo $! > "$RUN/frontend.pid" )
  echo "controls-translator private stack starting: backend :$BPORT, frontend :$FPORT (data $DATA_DIR)"
  for i in $(seq 1 90); do
    code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$BPORT/api/schemas" 2>/dev/null || echo 000)"
    [[ "$code" == "200" ]] && { echo "controls-translator private backend READY (http $code) after ${i}s"; return 0; }
    sleep 1
  done
  echo "controls-translator private backend did NOT become ready in 90s — see $RUN/backend.log" >&2
  return 1
}

stop() {
  _kill_pidfile "$RUN/frontend.pid"
  _kill_pidfile "$RUN/backend.pid"
  _kill_port "$BPORT"; _kill_port "$FPORT"
  echo "controls-translator private stack stopped (ports $BPORT/$FPORT)"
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