#!/usr/bin/env bash
# Controls & QMS Plan 5 coder self-verification stack (deviations + auditor packet).
#
# WHY THIS EXISTS: the shared stacks (:3001/:5174 and the :3215/:3216 and
# :3217/:5217 fixture stacks) are owned by other work and must never be
# signalled by this task. This script starts a PRIVATE, coder-owned stack on
# its own free ports with its own disposable data dir, modeled on
# scripts/controls-ai-translator-private-stack.sh. It NEVER signals
# :5174/:3001/:3215/:3216/:3217/:5217 and never kills a process it did not
# start.
#
#   usage: scripts/qms-deviations-private-stack.sh start|stop|status
#
# Ports: backend 3219, frontend 5219.
#
# Policy posture: POL-TRACKED. It declares BOTH requireVerifiedSessionIdentity
# (allow — so header/session seeding is zero-friction for the e2e fixture) AND
# deviationDrafting (allow — so the deviation-draft flow is actually offered).
# POL-SANDBOX would gate drafting (deny); POL-REGULATED would reject header
# identity (deny). POL-TRACKED is the posture that exercises the full flow.
#
# Fixture credential: once the backend is READY, the script provisions the
# local admin's e2e fixture password via the self-service bootstrap window
# (POST /api/auth/set-password — TEST-HARNESS data, best-effort: a reused data
# dir keeps its existing verifier and the e2e logins with it). The e2e fixture
# then logs in and uses the session identity for everything — establishing a
# credential closes the x-user-id admin bootstrap window BY DESIGN, so no
# fixture step may depend on it.
set -uo pipefail

WT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$HOME/.local/state/cl-qms-deviations"
BPORT=3219
FPORT=5219
STATE_DIR="$HOME/.local/state/cl-qms-deviations-stack"
FIXTURE_DIR="$STATE_DIR/fixture"
DATA_DIR="$STATE_DIR/data"
CFG="$FIXTURE_DIR/config.yaml"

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
# Only OUR ports (3219/5219) — never a pattern that could reach a shared stack.
_kill_port() {
  local port="$1"
  if command -v lsof >/dev/null 2>&1; then
    for p in $(lsof -ti tcp:"$port" -sTCP:LISTEN 2>/dev/null || true); do _pid_alive "$p" && kill -9 "$p" 2>/dev/null || true; done
  fi
}

write_config() {
  mkdir -p "$RUN" "$FIXTURE_DIR" "$DATA_DIR" "$FIXTURE_DIR/records"
  # The server resolves schema/ + records/ under APP_BASE_PATH; the schema
  # tree is a symlink to the worktree (like the Plan 1/2/3 fixture stacks).
  ln -sfn "$WT/schema" "$FIXTURE_DIR/schema"
  cat > "$CFG" <<YAML
server:
  port: $BPORT
  host: 127.0.0.1
  logLevel: info
  dataDir: $DATA_DIR
lab:
  # POL-TRACKED: requireVerifiedSessionIdentity allow + deviationDrafting allow.
  policyBundleId: POL-TRACKED
  materialTracking:
    mode: relaxed
    allowAdHocEventInstances: true
YAML
}

start() {
  write_config
  ( cd "$WT/server" && APP_BASE_PATH="$FIXTURE_DIR" PORT="$BPORT" HOST=127.0.0.1 \
      CONFIG_PATH="$CFG" \
      setsid nohup npx tsx src/server.ts > "$RUN/backend.log" 2>&1 9>&- & echo $! > "$RUN/backend.pid" )
  ( cd "$WT/app" && VITE_API_PROXY="http://127.0.0.1:$BPORT" \
      setsid nohup npx vite --host 127.0.0.1 --port "$FPORT" --strictPort > "$RUN/frontend.log" 2>&1 9>&- & echo $! > "$RUN/frontend.pid" )
  echo "qms-deviations private stack starting: backend :$BPORT, frontend :$FPORT (data $DATA_DIR, bundle POL-TRACKED)"
  for i in $(seq 1 90); do
    code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$BPORT/api/schemas" 2>/dev/null || echo 000)"
    if [[ "$code" == "200" ]]; then
      # Provision the e2e fixture credential via the self-service bootstrap
      # window (open only while no verifier exists — best-effort; a reused data
      # dir keeps its existing verifier). Keep in sync with the fixture's
      # FIXTURE_PASSWORD (app/e2e/fixtures/qmsDeviationPacketFixture.ts).
      pw_code="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
        -d '{"password":"qms-fixture-pass"}' "http://127.0.0.1:$BPORT/api/auth/set-password" 2>/dev/null || echo 000)"
      echo "qms-deviations private backend READY (http $code) after ${i}s (fixture credential provisioning: http $pw_code)"
      return 0
    fi
    sleep 1
  done
  echo "qms-deviations private backend did NOT become ready in 90s — see $RUN/backend.log" >&2
  return 1
}

stop() {
  _kill_pidfile "$RUN/frontend.pid"
  _kill_pidfile "$RUN/backend.pid"
  _kill_port "$BPORT"; _kill_port "$FPORT"
  echo "qms-deviations private stack stopped (ports $BPORT/$FPORT)"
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
