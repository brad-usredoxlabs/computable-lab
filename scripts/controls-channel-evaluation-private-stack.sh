#!/usr/bin/env bash
# Controls Plan 2 coder/review self-verification stack (channel-evaluation proof).
#
# WHY THIS EXISTS: the shared stacks (:3001/:5174) and the other controls
# fixture stacks (:3215/:3217 / :5215/:5217) are owned by other work and must
# never be signalled by this task. This script starts a PRIVATE, task-owned
# stack on its own ports with its own disposable data dir, modeled on
# scripts/controls-mark-as-control-private-stack.sh.
#
#   usage: scripts/controls-channel-evaluation-private-stack.sh start|stop|status
#
# Ports: backend 3216, frontend 5216. start() re-checks both ports and fails
# loudly if either is occupied — it never steals a port and never signals a
# process it did not start. stop() kills ONLY pids recorded in this script's
# pidfiles; if a port is still listening afterwards it is foreign and left
# alone (reported, not killed).
#
# Policy data: the scalar-comparator evaluator loads
# config/controls/scalar-comparator.yaml module-relative to the worktree, so
# the stack exercises the repo's declared policy data as-is (no baked-in
# thresholds — Principle 6/9). The fixture config below only sets port/host
# and the disposable data dir.
set -uo pipefail

WT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$HOME/.local/state/cl-controls-channel-eval"
BPORT=3216
FPORT=5216
STATE_DIR="$HOME/.local/state/cl-controls-channel-eval-stack"
FIXTURE_DIR="$STATE_DIR/fixture"
DATA_DIR="$STATE_DIR/data"
CFG="$FIXTURE_DIR/config.yaml"

NODE_BIN=/home/brad/.local/share/mise/installs/node/26.13.1/bin
export PATH="$NODE_BIN:/home/brad/.local/bin:/usr/local/bin:/usr/bin:/bin"

_pid_alive() { [[ -n "${1:-}" ]] && kill -0 "$1" 2>/dev/null; }
_port_listening() {
  if command -v lsof >/dev/null 2>&1; then
    lsof -ti tcp:"$1" -sTCP:LISTEN >/dev/null 2>&1
  else
    ! curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$1/" 2>/dev/null
  fi
}
_kill_pidfile() {
  # Kills ONLY the pid this script recorded. Never a port sweep: a foreign
  # listener on our port is reported and left untouched.
  local f="$1" port="$2"
  if [[ -f "$f" ]]; then
    local p; p="$(cat "$f" 2>/dev/null || true)"
    if _pid_alive "$p"; then
      kill "$p" 2>/dev/null || true
      sleep 1
      _pid_alive "$p" && kill -9 "$p" 2>/dev/null || true
    fi
    rm -f "$f"
  fi
  if _port_listening "$port"; then
    echo "warning: port $port is still listening after stop — that process is NOT ours (no pidfile); leaving it alone" >&2
  fi
}

write_config() {
  mkdir -p "$RUN" "$FIXTURE_DIR" "$DATA_DIR" "$FIXTURE_DIR/records"
  # The server resolves schema/ + records/ under APP_BASE_PATH; the schema
  # tree is a symlink to the worktree (like the sibling controls stacks).
  ln -sfn "$WT/schema" "$FIXTURE_DIR/schema"
  cat > "$CFG" <<YAML
server:
  port: $BPORT
  host: 127.0.0.1
  logLevel: info
  dataDir: $DATA_DIR
YAML
}

start() {
  # Fail loudly rather than steal a port (or kill whoever holds it).
  for port in "$BPORT" "$FPORT"; do
    if _port_listening "$port"; then
      echo "controls-channel-evaluation private stack: port $port already in use — refusing to start (find the owner; this script will not signal foreign processes)" >&2
      return 1
    fi
  done
  write_config
  ( cd "$WT/server" && APP_BASE_PATH="$FIXTURE_DIR" PORT="$BPORT" HOST=127.0.0.1 \
      CONFIG_PATH="$CFG" \
      setsid nohup npx tsx src/server.ts > "$RUN/backend.log" 2>&1 9>&- & echo $! > "$RUN/backend.pid" )
  ( cd "$WT/app" && VITE_API_PROXY="http://127.0.0.1:$BPORT" \
      setsid nohup npx vite --host 127.0.0.1 --port "$FPORT" --strictPort > "$RUN/frontend.log" 2>&1 9>&- & echo $! > "$RUN/frontend.pid" )
  echo "controls-channel-evaluation private stack starting: backend :$BPORT, frontend :$FPORT (data $DATA_DIR)"
  for i in $(seq 1 90); do
    code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$BPORT/api/schemas" 2>/dev/null || echo 000)"
    [[ "$code" == "200" ]] && { echo "controls-channel-evaluation private backend READY (http $code) after ${i}s"; return 0; }
    sleep 1
  done
  echo "controls-channel-evaluation private backend did NOT become ready in 90s — see $RUN/backend.log" >&2
  return 1
}

stop() {
  _kill_pidfile "$RUN/frontend.pid" "$FPORT"
  _kill_pidfile "$RUN/backend.pid" "$BPORT"
  echo "controls-channel-evaluation private stack stopped (ports $BPORT/$FPORT)"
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