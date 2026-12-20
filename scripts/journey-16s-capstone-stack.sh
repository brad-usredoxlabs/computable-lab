#!/usr/bin/env bash
# Journey 16S capstone browser-verification stack (PRIVATE, task-scoped).
#
# WHY THIS EXISTS: the capstone e2e (app/e2e/journey-16s-capstone.spec.ts) needs
# an isolated preview so it never touches the live :5174/:3001 data or any shared
# service. Like scripts/golden-lifecycle-private-stack.sh it starts its own
# backend and frontend on its own ports with its own disposable data dir, and it
# NEVER signals :3001/:5174 and never restarts any systemd unit.
#
#   usage: scripts/journey-16s-capstone-stack.sh start|stop|status
#
# Ports: frontend 5220 (fixed, the acceptance base URL), backend BPORT
# (default 3220, verified free at start). Data root:
#   /home/brad/.local/state/computable-lab-journey-16s/data
# The seed fixture (app/e2e/fixtures/journey-16s-capstone-seed.mts) shares this
# root through the harness bridge, so the seeded conversation, target set and
# collection live in exactly this stack's durable repository and task store.
set -uo pipefail

WT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$WT/.run/journey-16s-capstone"
BPORT="${JOURNEY_16S_BACKEND_PORT:-3220}"
FPORT=5220
DATA_DIR=/home/brad/.local/state/computable-lab-journey-16s/data
CFG="$RUN/config.yaml"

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
# Only OUR ports — never a pattern that could reach a product stack.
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
  id: main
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
transactions:
  publicationMode: enabled
storageDevices:
- id: task-artifacts
  label: Journey 16S capstone e2e artifacts
  kind: local-mount
  default: true
  mountPath: $DATA_DIR/artifacts
YAML
  chmod 600 "$CFG"
}

start() {
  # Fail fast instead of orphaning a second stack: the e2e owns the lifecycle
  # (stop -> seed -> start) and reviewers use the same script.
  if _port_listening "$BPORT" || _port_listening "$FPORT"; then
    echo "journey-16s capstone stack: port(s) $BPORT/$FPORT already in use — run 'stop' first" >&2
    return 1
  fi
  write_config
  ( cd "$WT/server" && APP_BASE_PATH=.. PORT="$BPORT" HOST=127.0.0.1 \
      CONFIG_PATH="$CFG" \
      setsid nohup npx tsx src/server.ts > "$RUN/backend.log" 2>&1 9>&- & echo $! > "$RUN/backend.pid" )
  ( cd "$WT/app" && VITE_API_PROXY="http://localhost:$BPORT" \
      setsid nohup npx vite --host 127.0.0.1 --port "$FPORT" > "$RUN/frontend.log" 2>&1 9>&- & echo $! > "$RUN/frontend.pid" )
  echo "journey-16s capstone stack starting: backend :$BPORT, frontend :$FPORT (data $DATA_DIR)"
  for i in $(seq 1 240); do
    code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$BPORT/api/schemas" 2>/dev/null || echo 000)"
    if [[ "$code" == "200" ]]; then
      web="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$FPORT/" 2>/dev/null || echo 000)"
      echo "journey-16s capstone backend READY (http $code) after ${i}s; frontend http $web"
      return 0
    fi
    sleep 1
  done
  echo "journey-16s capstone backend did NOT become ready in 240s — see $RUN/backend.log" >&2
  return 1
}

stop() {
  _kill_pidfile "$RUN/frontend.pid"
  _kill_pidfile "$RUN/backend.pid"
  _kill_port "$BPORT"; _kill_port "$FPORT"
  # The listener pid can differ from the pidfile pid (npx wrappers, setsid
  # session leaders), so keep re-killing whatever holds our ports until they
  # are actually free. Bounded: never touches ports outside $BPORT/$FPORT.
  for _ in $(seq 1 20); do
    _port_listening "$BPORT" || _port_listening "$FPORT" || break
    _kill_port "$BPORT"; _kill_port "$FPORT"
    sleep 0.5
  done
  echo "journey-16s capstone stack stopped (ports $BPORT/$FPORT)"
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