#!/usr/bin/env bash
# Keeps a local Amper dev server on the latest main, hands-free.
# Every 30 seconds: fast-forward to origin/main if the working tree is clean,
# reinstall packages / run migrations when those changed, and make sure
# `next dev` is up on port 3000 (Next hot-reloads code changes by itself).
#
# Start:  nohup scripts/dev-sync.sh > /tmp/amper-sync.log 2>&1 &
# Stop:   pkill -f dev-sync.sh
set -u
cd "$(dirname "$0")/.."
PORT=${PORT:-3000}
DEV_LOG=${DEV_LOG:-/tmp/amper-dev.log}

start_dev() {
  echo "[$(date '+%H:%M:%S')] starting next dev on :$PORT"
  nohup npm run dev -- -p "$PORT" >"$DEV_LOG" 2>&1 &
}

restart_dev() {
  pids=$(lsof -ti tcp:"$PORT" -sTCP:LISTEN 2>/dev/null)
  [ -n "$pids" ] && kill $pids 2>/dev/null && sleep 2
  start_dev
}

while true; do
  if git fetch -q origin main 2>/dev/null; then
    local_head=$(git rev-parse HEAD)
    remote_head=$(git rev-parse origin/main)
    if [ "$local_head" != "$remote_head" ]; then
      if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
        echo "[$(date '+%H:%M:%S')] local edits present; not pulling"
      elif git merge-base --is-ancestor "$local_head" "$remote_head"; then
        changed=$(git diff --name-only "$local_head" "$remote_head")
        git merge -q --ff-only origin/main && echo "[$(date '+%H:%M:%S')] updated to $(git rev-parse --short HEAD)"
        needs_restart=0
        if echo "$changed" | grep -qE '^package(-lock)?\.json$'; then npm install --silent && needs_restart=1; fi
        if echo "$changed" | grep -qE '^drizzle/'; then npm run -s db:migrate; fi
        if echo "$changed" | grep -qE '^(next\.config|\.env)'; then needs_restart=1; fi
        [ "$needs_restart" = 1 ] && restart_dev
      else
        echo "[$(date '+%H:%M:%S')] local main has its own commits; not pulling"
      fi
    fi
  fi
  if ! curl -s -o /dev/null -m 20 "http://localhost:$PORT"; then start_dev; sleep 15; fi
  sleep 30
done
