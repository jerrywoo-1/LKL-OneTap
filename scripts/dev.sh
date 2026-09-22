#!/bin/bash
set -Eeuo pipefail

PORT="${PORT:-5002}"
COZE_WORKSPACE_PATH="${COZE_WORKSPACE_PATH:-$(pwd)}"
DEPLOY_RUN_PORT="${DEPLOY_RUN_PORT:-$PORT}"

cd "${COZE_WORKSPACE_PATH}"

kill_port_if_listening() {
  local pids
  pids=$(lsof -nP -iTCP:"${DEPLOY_RUN_PORT}" -sTCP:LISTEN -t 2>/dev/null || true)
  if [[ -z "${pids}" ]]; then
    echo "Port ${DEPLOY_RUN_PORT} is free."
    return
  fi
  echo "Port ${DEPLOY_RUN_PORT} in use by PIDs: ${pids} (SIGKILL)"
  echo "${pids}" | xargs kill -9 2>/dev/null || true
  sleep 1
}

echo "Clearing port ${PORT} before start."
kill_port_if_listening
echo "Starting AI open platform on port ${PORT}..."
npx next dev --webpack --port "$PORT"
