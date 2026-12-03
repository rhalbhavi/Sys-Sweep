#!/usr/bin/env bash
set -euo pipefail

project_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
state_dir="${XDG_STATE_HOME:-$HOME/.local/state}/sys-sweep"
daemon_binary="$project_dir/daemon/target/debug/sys-sweep-daemon"
mkdir -p "$state_dir"

if ! command -v cargo >/dev/null 2>&1; then
  notify-send "Sys Sweep" "Rust/Cargo is required for the first launch." 2>/dev/null || true
  exit 1
fi

for process_dir in /proc/[0-9]*; do
  running_binary="$(readlink "$process_dir/exe" 2>/dev/null || true)"
  running_binary="${running_binary% (deleted)}"
  if [[ "$running_binary" == "$daemon_binary" ]]; then
    kill "${process_dir##*/}" 2>/dev/null || true
  fi
done

cargo build --manifest-path "$project_dir/daemon/Cargo.toml" >"$state_dir/launcher.log" 2>&1 || {
  notify-send "Sys Sweep" "Could not build the local monitor. See $state_dir/launcher.log" 2>/dev/null || true
  exit 1
}

"$project_dir/daemon/target/debug/sys-sweep-daemon" >>"$state_dir/launcher.log" 2>&1 &
daemon_pid=$!
trap 'kill "$daemon_pid" 2>/dev/null || true' EXIT

ready=0
for _ in $(seq 1 50); do
  if curl --silent --fail http://127.0.0.1:8765/ >/dev/null 2>&1; then
    ready=1
    break
  fi
  if ! kill -0 "$daemon_pid" 2>/dev/null; then
    break
  fi
  sleep 0.2
done

if [[ "$ready" -ne 1 ]]; then
  notify-send "Sys Sweep" "The local monitor did not start. See $state_dir/launcher.log" 2>/dev/null || true
  exit 1
fi

xdg-open http://127.0.0.1:8765/ >/dev/null 2>&1 || true
wait "$daemon_pid"
