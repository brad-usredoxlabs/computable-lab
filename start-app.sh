#!/usr/bin/env bash
set -euo pipefail

# Managed local runtime: avoid launching the historical NAS checkout.
if [[ -x "$HOME/.local/bin/computable-lab" ]]; then
  exec "$HOME/.local/bin/computable-lab" start "${FRONTEND_PORT:-5193}"
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/server"
FRONTEND_DIR="$ROOT_DIR/app"
RUNTIME_DIR="$ROOT_DIR/.run"

ALL_FRONTEND_PORTS=(5174 5192 5193)
ALL_BACKEND_PORTS=(3001 3192 3093)

TARGET_PORT=""
STOP_ALL=0
while getopts ":p:ah" opt; do
  case "$opt" in
    p) TARGET_PORT="$OPTARG" ;;
    a) STOP_ALL=1 ;;
    h)
      echo "Usage: $0 [-p <frontend-port>] [-a]"
      echo "  (no args)   Restart only this checkout's configured frontend/backend (default 5174/3001)."
      echo "  -p <port>   Stop and restart only the specified frontend port and its paired backend."
      echo "  -a          Explicitly stop all known CL stacks before starting the selected pair."
      exit 0
      ;;
    :)
      echo "Option -$OPTARG requires a port number." >&2
      exit 2
      ;;
    \?)
      echo "Unknown option: -$OPTARG" >&2
      exit 2
      ;;
  esac
done

backend_for_frontend() {
  case "$1" in
    5174) echo 3001 ;;
    5192) echo 3192 ;;
    5193) echo 3093 ;;
    *) echo "${BACKEND_PORT:-3001}" ;;
  esac
}

if [[ -n "$TARGET_PORT" ]]; then
  FRONTEND_PORT="$TARGET_PORT"
  BACKEND_PORT="$(backend_for_frontend "$TARGET_PORT")"
else
  FRONTEND_PORT="${FRONTEND_PORT:-5174}"
  BACKEND_PORT="${BACKEND_PORT:-3001}"
fi

mkdir -p "$RUNTIME_DIR"

kill_pid_if_running() {
  local pid="$1"
  if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
    sleep 1
    kill -9 "$pid" 2>/dev/null || true
  fi
}

kill_from_pid_file() {
  local pid_file="$1"
  if [[ -f "$pid_file" ]]; then
    local pid
    pid="$(cat "$pid_file" 2>/dev/null || true)"
    kill_pid_if_running "$pid"
    rm -f "$pid_file"
  fi
}

kill_by_port() {
  local port="$1"
  local pids=""
  if command -v lsof >/dev/null 2>&1; then
    pids="$(lsof -ti tcp:"$port" -sTCP:LISTEN 2>/dev/null || true)"
  elif command -v ss >/dev/null 2>&1; then
    pids="$(ss -tlnp "sport = :$port" 2>/dev/null | grep -oE 'pid=[0-9]+' | cut -d= -f2 | sort -u || true)"
  fi
  if [[ -n "$pids" ]]; then
    while IFS= read -r pid; do
      [[ -n "$pid" ]] && kill_pid_if_running "$pid"
    done <<< "$pids"
  fi
}

kill_by_pattern() {
  local pattern="$1"
  local pids
  pids="$(pgrep -f "$pattern" 2>/dev/null || true)"
  if [[ -n "$pids" ]]; then
    while IFS= read -r pid; do
      [[ -n "$pid" ]] && kill_pid_if_running "$pid"
    done <<< "$pids"
  fi
}

if [[ "$STOP_ALL" != 1 ]]; then
  echo "Stopping CL stack on frontend :$FRONTEND_PORT / backend :$BACKEND_PORT..."
  kill_by_port "$BACKEND_PORT"
  kill_by_port "$FRONTEND_PORT"
else
  echo "Stopping all CL instances and backends (5174/3001, 5192/3192, 5193/3093)..."
  kill_from_pid_file "$RUNTIME_DIR/backend.pid"
  kill_from_pid_file "$RUNTIME_DIR/frontend.pid"

  kill_by_pattern "$BACKEND_DIR.*src/server.ts"
  kill_by_pattern "$BACKEND_DIR.*dist/server.js"
  kill_by_pattern "$FRONTEND_DIR.*vite"
  kill_by_pattern "tsx.*src/server\.ts"
  kill_by_pattern "node.*dist/server\.js"

  for p in "${ALL_BACKEND_PORTS[@]}" "$BACKEND_PORT"; do
    kill_by_port "$p"
  done
  for p in "${ALL_FRONTEND_PORTS[@]}" "$FRONTEND_PORT"; do
    kill_by_port "$p"
  done
fi

# Give the OS a moment to release file handles before removing locks.
sleep 1

# Remove stale git locks in the workspace cache. Concurrent server instances
# (or a crashed write) can leave these behind and block every subsequent write.
WORKSPACE_ROOT="${CL_WORKSPACE_ROOT:-/tmp/cl-workspaces}"
if [[ -d "$WORKSPACE_ROOT" ]]; then
  find "$WORKSPACE_ROOT" -type f \( -name 'index.lock' -o -name 'HEAD.lock' -o -name 'packed-refs.lock' -o -name 'config.lock' \) -print -delete 2>/dev/null || true
fi

AGENT_WORKBENCH_ROOT="${AGENT_WORKBENCH_ROOT:-$HOME/git/agent-workbench}"
FIXIT_RETRIEVAL_RERANK_MODEL="${FIXIT_RETRIEVAL_RERANK_MODEL:-BAAI/bge-reranker-v2-m3}"
FIXIT_RETRIEVAL_USE_GPU="${FIXIT_RETRIEVAL_USE_GPU:-1}"

# Start backend (APP_BASE_PATH points to monorepo root so schema/ and records/ resolve).
(
  cd "$BACKEND_DIR"
  PORT="$BACKEND_PORT" \
    APP_BASE_PATH="$ROOT_DIR" \
    AGENT_WORKBENCH_ROOT="$AGENT_WORKBENCH_ROOT" \
    FIXIT_RETRIEVAL_RERANK_MODEL="$FIXIT_RETRIEVAL_RERANK_MODEL" \
    FIXIT_RETRIEVAL_USE_GPU="$FIXIT_RETRIEVAL_USE_GPU" \
    nohup npm run dev > "$RUNTIME_DIR/backend.log" 2>&1 &
  echo $! > "$RUNTIME_DIR/backend.pid"
)

# Start frontend.
(
  cd "$FRONTEND_DIR"
  nohup npm run dev -- --host 0.0.0.0 --port "$FRONTEND_PORT" > "$RUNTIME_DIR/frontend.log" 2>&1 &
  echo $! > "$RUNTIME_DIR/frontend.pid"
)

BACKEND_PID="$(cat "$RUNTIME_DIR/backend.pid")"
FRONTEND_PID="$(cat "$RUNTIME_DIR/frontend.pid")"

sleep 1

if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
  echo "Backend failed to start. See $RUNTIME_DIR/backend.log"
  exit 1
fi

if ! kill -0 "$FRONTEND_PID" 2>/dev/null; then
  echo "Frontend failed to start. See $RUNTIME_DIR/frontend.log"
  exit 1
fi

echo "Backend started (PID $BACKEND_PID) on http://localhost:$BACKEND_PORT"
echo "Frontend started (PID $FRONTEND_PID) on http://localhost:$FRONTEND_PORT"
echo "Logs:"
echo "  $RUNTIME_DIR/backend.log"
echo "  $RUNTIME_DIR/frontend.log"
