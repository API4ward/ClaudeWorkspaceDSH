#!/usr/bin/env bash
# Two DSH instances on this machine for the All-in-one trial (dev only, not shipped).
#
#   plugins/aio/scripts/instances.sh start embedded     # B's plugin runs the relay
#   plugins/aio/scripts/instances.sh start standalone   # the standalone dsh-aio-relay process runs it
#   plugins/aio/scripts/instances.sh stop
#
# Everything lives in .dshw/run/aio-trial/<mode>/: homes a/ and b/ (DSH_HOME), logs, pids, URLs.
# A is http://127.0.0.1:3111, B is http://127.0.0.1:3112, the relay is ws://127.0.0.1:7411.
# B's model is DSH's mock LLM on :8132 (always answers with a fixed text); A's model is :8131,
# started by trial.mjs per step. Needs bin/dshw build (tarballs) and scripts/pack-relay.sh.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
ws=$(cd "$here/../.." && pwd)
WS=$ws
# shellcheck source=/dev/null
source "$ws/workspace.env"
# shellcheck source=/dev/null
source "$here/plugin.env"
dist="$here/dist/dsh-$DSH_VERSION"
bundle="$dist/${PKG_SCOPE#@}-dsh-aio-bundle-$VERSION.tgz"
relay_tgz="$dist/${PKG_SCOPE#@}-dsh-aio-relay-$VERSION.tgz"
dsh="$ws/node_modules/.bin/dsh"
A_PORT=3111 B_PORT=3112 RELAY_PORT=7411 MOCK_A=8131 MOCK_B=8132

cmd=${1:-}
mode=${2:-embedded}
root="$ws/.dshw/run/aio-trial"

stop_all() {
  for f in "$root"/*/*.pid; do
    [ -f "$f" ] || continue
    kill "$(cat "$f")" 2>/dev/null || true
    rm -f "$f"
  done
}

wait_url() { # log file → prints the tokenized URL
  local log=$1 i
  for i in $(seq 1 90); do
    if grep -q 'token=' "$log" 2>/dev/null; then grep -o 'http://[^ ]*token=[^ ]*' "$log" | head -1; return 0; fi
    sleep 1
  done
  tail -30 "$log" >&2
  return 1
}

start_dsh() { # name port mock-port relay-enabled
  local name=$1 port=$2 mock=$3 relay=$4 home="$run/homes/$1"
  mkdir -p "$home/documents"
  (cd "$ws" && DSH_HOME=$home "$dsh" plugin --profile web add "$bundle" >/dev/null)
  cat > "$run/$name.patch.yml" <<EOF
- id: workspace-controller
  config:
    documentsDirectory: '$home/documents'
- id: aio
  config:
    machineName: '$(echo "$name" | tr '[:lower:]' '[:upper:]')'
    relayServer:
      enabled: $relay
      host: 127.0.0.1
      port: $RELAY_PORT
      tlsCertFile: ''
      tlsKeyFile: ''
      publicUrl: ''
EOF
  (
    cd "$ws"
    DSH_HOME=$home DEEPSEEK_BASE_URL="http://127.0.0.1:$mock/v1" DEEPSEEK_API_KEY=mock-key \
      nohup "$dsh" web --patch "$run/$name.patch.yml" --host 127.0.0.1 --port "$port" --no-open \
      < /dev/null > "$run/$name.log" 2>&1 &
    echo $! > "$run/$name.pid"
  )
}

case $cmd in
  start)
    [ -f "$bundle" ] || { echo "no $bundle; run bin/dshw build" >&2; exit 1; }
    stop_all
    run="$root/$mode"
    rm -rf "$run" && mkdir -p "$run/homes"
    # B's model: answers every request with a fixed report.
    (cd "$ws/DSH" || exit 1; nohup node --import tsx packages/test-support/llm-mock-server/src/bin.ts --port "$MOCK_B" --sequence success --repeat-last \
      --success-text "B 的 agent：已在机器 B 上完成任务，构建通过（这是 B 的模型给出的回答）。" \
      < /dev/null > "$run/mock-b.log" 2>&1 & echo $! > "$run/mock-b.pid")
    if [ "$mode" = standalone ]; then
      [ -f "$relay_tgz" ] || { echo "no $relay_tgz; run scripts/pack-relay.sh" >&2; exit 1; }
      # Install the standalone relay like an operator would: from its tarball, with only its own dependency (ws).
      mkdir -p "$run/relay" && tar xzf "$relay_tgz" -C "$run/relay"
      (cd "$run/relay/package" && npm_config_cache="$ws/.dshw/tmp/npm-cache" npm install --omit=dev --no-audit --no-fund --silent >/dev/null)
      (cd "$run/relay/package" || exit 1; nohup node bin.js --host 127.0.0.1 --port "$RELAY_PORT" --key-file "$run/relay.key" \
        < /dev/null > "$run/relay.log" 2>&1 & echo $! > "$run/relay.pid")
      start_dsh a "$A_PORT" "$MOCK_A" false
      start_dsh b "$B_PORT" "$MOCK_B" false
    else
      start_dsh a "$A_PORT" "$MOCK_A" false
      start_dsh b "$B_PORT" "$MOCK_B" true
    fi
    wait_url "$run/a.log" > "$run/a.url"
    wait_url "$run/b.log" > "$run/b.url"
    echo "$mode" > "$root/mode"
    echo "A and B are up ($mode); URLs in $run/a.url and $run/b.url"
    ;;
  stop)
    stop_all
    echo stopped
    ;;
  *)
    echo "usage: $0 start embedded|standalone | stop" >&2
    exit 2
    ;;
esac
