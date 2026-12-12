#!/usr/bin/env bash
# Two-machine debug setup for All-in-one (dev only, not shipped). DEBUG.md explains it.
#
# Topology: the remote (default ssh host aws-london, folder ~/aio-trial/trial-kit) runs the standalone
# relay and DSH in server mode, each in a window of tmux session `dsh`; this Mac is a slaver in DSH
# Desktop (the kit's desktop environment), with its kit folder in .dshw/run/remote/trial-kit.
#
#   remote.sh push                     pack nothing; copy dist/aio-trial-kit-*.tar.gz to the remote kit folder
#   remote.sh server                   remote: ./kit.sh server (install or replace the plugin, write settings)
#   remote.sh start [relay|dsh|all]    remote: (re)start in the tmux windows (stops what runs there first)
#   remote.sh stop  [relay|dsh|all]    remote: Ctrl-C the window's process, leave a shell
#   remote.sh status                   remote: build, kit status, tmux windows, kit processes
#   remote.sh logs  relay|dsh [N]      remote: last N lines (secrets redacted); follow relay|dsh: tail -F
#   remote.sh drops [relay|built-in]   relay log: connects and disconnects per machine
#   remote.sh tunnel up|down           ssh -L to the remote UI (and -R for the mock model with AIO_MOCK=1)
#   remote.sh url                      save the remote UI's token URL (through the tunnel) to a 0600 file
#   remote.sh collect                  ./kit.sh collect on both sides; the remote report is copied here
#   remote.sh local <kit.sh args...>   the Mac's kit (NODE/PNPM below), e.g. local slaver Mac <ip>, local status
#   remote.sh local launch|quit|url    open DSH Desktop with its output in a file / quit it / save its token URL
#   remote.sh local run|halt           CLI environment (AIO_LOCAL_ENV=cli): ./kit.sh start in the background / stop it
#   remote.sh config                   print the settings in effect
#
# Settings (environment, or .dshw/remote.env, which is not tracked):
#   AIO_REMOTE=aws-london          ssh host
#   AIO_REMOTE_DIR=aio-trial       remote folder (relative to the remote home); the kit is <dir>/trial-kit
#   AIO_REMOTE_NAME=$AIO_REMOTE    machine name of the remote
#   AIO_REMOTE_IP                  address the Mac reaches the remote at (default: the remote's `tailscale ip -4`)
#   AIO_RELAY_PORT=7400            standalone relay
#   AIO_SERVER_RELAY_PORT=7401     the server's built-in relay
#   AIO_REMOTE_PUBLIC_URL          where the remote UI is opened through a proxy (default: the https URL that
#                                  `tailscale serve status` maps to 127.0.0.1:3100; `none` for none)
#   AIO_TMUX=dsh, AIO_TMUX_WEB=web, AIO_TMUX_RELAY=relay
#   AIO_TUNNEL_PORT=3100           local port of the tunnel to the remote UI (same as the remote port, so the
#                                  Host header matches the address DSH listens on)
#   AIO_MOCK=1                     remote DSH uses a mock model on the Mac (tunnel -R 18142 → 127.0.0.1:8142)
#   AIO_LOCAL_NAME=Mac, AIO_LOCAL_ENV=desktop
#   AIO_LOCAL_KIT=.dshw/run/remote/trial-kit   the Mac's kit folder (another one for a CLI rehearsal)
#   NODE, PNPM                     the Mac's node and pnpm(.mjs) for the kit (default: Desktop's runtime in ~/.dsh)
# Never printed: DSH web tokens, pairing codes, relay keys (logs are redacted; URLs go to 0600 files).
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
ws=$(cd "$here/../.." && pwd)
run="$ws/.dshw/run/remote"
mkdir -p "$run"
# shellcheck source=/dev/null
[ -f "$ws/.dshw/remote.env" ] && . "$ws/.dshw/remote.env"

AIO_REMOTE=${AIO_REMOTE:-aws-london}
AIO_REMOTE_DIR=${AIO_REMOTE_DIR:-aio-trial}
AIO_REMOTE_NAME=${AIO_REMOTE_NAME:-$AIO_REMOTE}
AIO_RELAY_PORT=${AIO_RELAY_PORT:-7400}
AIO_SERVER_RELAY_PORT=${AIO_SERVER_RELAY_PORT:-7401}
AIO_TMUX=${AIO_TMUX:-dsh} AIO_TMUX_WEB=${AIO_TMUX_WEB:-web} AIO_TMUX_RELAY=${AIO_TMUX_RELAY:-relay}
AIO_TUNNEL_PORT=${AIO_TUNNEL_PORT:-3100}
AIO_MOCK=${AIO_MOCK:-0}
AIO_LOCAL_NAME=${AIO_LOCAL_NAME:-Mac}
AIO_LOCAL_ENV=${AIO_LOCAL_ENV:-desktop}
rt="$HOME/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies"
[ -n "${NODE:-}" ] || { [ -x "$rt/node/bin/node" ] && NODE="$rt/node/bin/node"; } || true
[ -n "${PNPM:-}" ] || { [ -f "$rt/pnpm/bin/pnpm.mjs" ] && PNPM="$rt/pnpm/bin/pnpm.mjs"; } || true
export NODE PNPM
REMOTE_UI_PORT=3100 REMOTE_MOCK_PORT=18142 LOCAL_MOCK_PORT=8142
LOCAL_KIT=${AIO_LOCAL_KIT:-$run/trial-kit}

die() { echo "remote.sh: $*" >&2; exit 1; }
# Secrets out of anything printed: DSH web tokens, pairing codes and tokens, relay keys.
redact() { sed -E 's/([?&]token=)[^&# "]+/\1<redacted>/g; s/aio1\.[A-Za-z0-9_-]{40,}/aio1.<redacted>/g; s/aio_[A-Za-z0-9_-]{43}/aio_<redacted>/g; s/aiorelay_[A-Za-z0-9_-]{43}/aiorelay_<redacted>/g'; }

# Run a bash script on the remote as a login shell (so ~/.local/bin and the like are on PATH), with
# K (the kit folder), D (the remote folder) and the given NAME=value pairs defined first.
rsh() { # [NAME=value ...] <<'EOF' script EOF
  local pre="K=\"\$HOME\"/$(printf %q "$AIO_REMOTE_DIR")/trial-kit; D=\"\$HOME\"/$(printf %q "$AIO_REMOTE_DIR"); T=$(printf %q "$AIO_TMUX");"
  local a
  for a in "$@"; do pre+=" ${a%%=*}=$(printf %q "${a#*=}");"; done
  { echo "set -euo pipefail; $pre"; cat; } | ssh -o BatchMode=yes "$AIO_REMOTE" 'bash -l -s'
}

remote_ip() {
  [ -n "${AIO_REMOTE_IP:-}" ] && { echo "$AIO_REMOTE_IP"; return; }
  AIO_REMOTE_IP=$(rsh <<'EOF'
tailscale ip -4 2>/dev/null | head -1
EOF
)
  [ -n "$AIO_REMOTE_IP" ] || die "set AIO_REMOTE_IP (no tailscale ip on $AIO_REMOTE)"
  echo "$AIO_REMOTE_IP"
}

public_url() {
  [ "${AIO_REMOTE_PUBLIC_URL:-}" = none ] && return 0
  [ -n "${AIO_REMOTE_PUBLIC_URL:-}" ] && { echo "$AIO_REMOTE_PUBLIC_URL"; return; }
  rsh P="$REMOTE_UI_PORT" <<'EOF'
# tailscale serve status: "https://host:port (tailnet only)" followed by "|-- / proxy http://127.0.0.1:<P>"
tailscale serve status 2>/dev/null | awk -v want="http://127.0.0.1:$P" '/^https:\/\//{u=$1} $NF==want && u!=""{print u "/"; exit}'
EOF
}

# --- remote ----------------------------------------------------------------------------------------
push_cmd() {
  local tgz build
  tgz=$(ls "$here"/dist/aio-trial-kit-*.tar.gz 2>/dev/null | head -1)
  [ -n "$tgz" ] || die "no dist/aio-trial-kit-*.tar.gz; run bin/dshw build && plugins/aio/scripts/pack-trial-kit.sh"
  build="$(git -C "$ws" rev-parse --short HEAD)$(git -C "$ws" status --porcelain -- plugins/aio | grep -q . && echo '+dirty' || true) packed $(date -u -r "$tgz" +%Y-%m-%dT%H:%MZ) pushed $(date -u +%Y-%m-%dT%H:%MZ)"
  rsh <<'EOF'
mkdir -p "$D/.incoming"
EOF
  scp -q -o BatchMode=yes "$tgz" "$AIO_REMOTE:$AIO_REMOTE_DIR/.incoming/kit.tar.gz"
  rsh BUILD="$build" <<'EOF'
in="$D/.incoming"
rm -rf "$in/trial-kit" && tar xzf "$in/kit.tar.gz" -C "$in"
(cd "$in/trial-kit/packages" && sha256sum -c --quiet ../SHA256SUMS)
mkdir -p "$K"
rm -rf "$K/packages"
cp -R "$in/trial-kit/packages" "$K/packages"
cp "$in/trial-kit/kit.sh" "$in/trial-kit/TRIAL.md" "$in/trial-kit/SHA256SUMS" "$K/"
echo "$BUILD" > "$K/BUILD"
rm -rf "$in"
echo "pushed to $K: $BUILD"
EOF
}

server_cmd() {
  local ip url
  ip=$(remote_ip); url=$(public_url)
  rsh NAME="$AIO_REMOTE_NAME" IP="$ip" PORT="$AIO_SERVER_RELAY_PORT" URL="$url" <<'EOF'
cd "$K"
./kit.sh server "$NAME" "$IP" --port "$PORT" ${URL:+--public-url "$URL"} --no-start 2>&1
EOF
}

# The kit's own processes in a window: DSH started with this kit's patch, the relay with this kit's key.
remote_stop() { # relay|dsh
  local win pat
  case $1 in relay) win=$AIO_TMUX_RELAY ;; dsh) win=$AIO_TMUX_WEB ;; esac
  rsh W="$win" <<'EOF'
tmux has-session -t "$T" 2>/dev/null || exit 0
tmux list-windows -t "$T" -F '#W' | grep -qx "$W" || exit 0
pane=$(tmux list-panes -t "$T:$W" -F '#{pane_pid}' | head -1)
# Ctrl-C reaches the foreground job (kit.sh, dsh or the relay); DSH drains for up to 5 s.
if pgrep -P "$pane" >/dev/null 2>&1; then
  tmux send-keys -t "$T:$W" C-c
  for _ in $(seq 1 30); do pgrep -P "$pane" >/dev/null 2>&1 || break; sleep 0.5; done
fi
tmux respawn-window -k -t "$T:$W" 'bash -l'
echo "stopped what ran in $T:$W"
EOF
}

remote_start() { # relay|dsh
  local win cmd ip
  case $1 in
    relay)
      win=$AIO_TMUX_RELAY ip=$(remote_ip)
      cmd="./kit.sh relay $(printf %q "$ip") --port $AIO_RELAY_PORT" ;;
    dsh)
      win=$AIO_TMUX_WEB cmd='./kit.sh start'
      [ "$AIO_MOCK" != 1 ] || cmd="env DEEPSEEK_BASE_URL=http://127.0.0.1:$REMOTE_MOCK_PORT/v1 DEEPSEEK_API_KEY=mock-key $cmd" ;;
  esac
  remote_stop "$1" >/dev/null
  rsh W="$win" CMD="$cmd" <<'EOF'
tmux has-session -t "$T" 2>/dev/null || tmux new-session -d -s "$T" -n "$W"
tmux list-windows -t "$T" -F '#W' | grep -qx "$W" || tmux new-window -d -t "$T:" -n "$W"
line="cd $(printf %q "$K") && $CMD; echo; echo \"[exited \$?; $(printf %q "$CMD") to start again]\"; exec bash -l"
tmux respawn-window -k -t "$T:$W" "bash -lc $(printf %q "$line")"
echo "started in $T:$W: $CMD"
EOF
}

status_cmd() {
  rsh <<'EOF'
echo "== build: $(cat "$K/BUILD" 2>/dev/null || echo 'not pushed')"
[ -x "$K/kit.sh" ] && (cd "$K" && ./kit.sh status 2>&1)
echo "== tmux $T"
tmux list-windows -t "$T" -F '  #I #W: #{pane_current_command} (pane pid #{pane_pid})' 2>/dev/null || echo "  no session $T"
echo "== processes of this kit"
ps -eo pid=,etime=,args= | grep -F -e "$K/" | grep -v -e grep -e 'bash -l -s' | cut -c1-200 | sed 's/^/  /' || true
EOF
}

logs_cmd() { # relay|dsh [N] | follow
  local which=$1 n=${2:-60} follow=${3:-}
  rsh WHICH="$which" N="$n" F="$follow" <<'EOF' | redact
case $WHICH in
  relay) f="$K/logs/relay.log" ;;
  dsh) f=$(ls -t "$K"/logs/dsh-*.log 2>/dev/null | head -1) ;;
  *) echo "relay or dsh"; exit 2 ;;
esac
[ -n "$f" ] && [ -f "$f" ] || { echo "no $WHICH log yet"; exit 0; }
echo "== $f"
if [ -n "$F" ]; then exec tail -n "$N" -F "$f"; else tail -n "$N" "$f"; fi
EOF
}

drops_cmd() { # relay (standalone) | built-in (the server's, in the DSH log)
  rsh WHICH="${1:-relay}" <<'EOF'
case $WHICH in
  relay) f="$K/logs/relay.log" ;;
  *) f=$(ls -t "$K"/logs/dsh-*.log 2>/dev/null | head -1) ;;
esac
[ -f "$f" ] || { echo "no log"; exit 0; }
echo "== $f"
{ grep -E 'relay: m[0-9a-f]+ (connected|disconnected)' "$f" || true; } | awk '
  { id=$3; ev=$4; sub(/;$/, "", ev); n[id" "ev]++; last[id]=$0; first[id]=first[id] ? first[id] : $1 }
  END { for (k in n) print "  " k ": " n[k]; for (id in last) print "  last for " id ": " last[id] }' | sort
grep -E 'disconnected' "$f" | tail -5 | sed 's/^/  /' || true
EOF
}

# The tunnel is a loop that reconnects: the ssh path to the remote can stall for a minute or more while the
# tested link is busy, and a dead tunnel looks like a DSH failure in the remote UI.
tunnel_cmd() {
  local pidf="$run/tunnel.pid"
  case ${1:-up} in
    up)
      if [ -f "$pidf" ] && kill -0 "$(cat "$pidf")" 2>/dev/null; then echo "tunnel already up (loop pid $(cat "$pidf"))"; return; fi
      local args=(-N -T -o ControlMaster=no -o ControlPath=none -o BatchMode=yes -o ExitOnForwardFailure=yes
        -o ServerAliveInterval=15 -o ServerAliveCountMax=8 -o ConnectTimeout=20 -L "127.0.0.1:$AIO_TUNNEL_PORT:127.0.0.1:$REMOTE_UI_PORT")
      [ "$AIO_MOCK" != 1 ] || args+=(-R "127.0.0.1:$REMOTE_MOCK_PORT:127.0.0.1:$LOCAL_MOCK_PORT")
      : > "$run/tunnel.log"
      nohup bash -c 'while :; do ssh "$@"; echo "$(date -u +%FT%TZ) ssh exited ($?); reconnecting" >&2; sleep 3; done' tunnel \
        "${args[@]}" "$AIO_REMOTE" < /dev/null >> "$run/tunnel.log" 2>&1 &
      echo $! > "$pidf"
      sleep 3
      grep -q 'cannot listen\|forwarding failed' "$run/tunnel.log" && { tunnel_cmd down >/dev/null; cat "$run/tunnel.log" >&2; die "tunnel did not come up"; }
      echo "tunnel up: http://127.0.0.1:$AIO_TUNNEL_PORT → $AIO_REMOTE:$REMOTE_UI_PORT$([ "$AIO_MOCK" = 1 ] && echo ", $AIO_REMOTE:$REMOTE_MOCK_PORT → mock model on :$LOCAL_MOCK_PORT") (reconnects; log $run/tunnel.log)" ;;
    down)
      if [ -f "$pidf" ] && kill -0 "$(cat "$pidf")" 2>/dev/null; then
        local loop
        loop=$(cat "$pidf")
        pkill -P "$loop" 2>/dev/null || true   # the ssh first: once the loop is gone it would be orphaned
        kill "$loop" 2>/dev/null || true
        sleep 0.5; pkill -P "$loop" 2>/dev/null || true
        echo "tunnel down"
      else echo "no tunnel"; fi
      rm -f "$pidf" ;;
  esac
}

url_cmd() { # the remote UI's token URL, through the tunnel, into a 0600 file
  local out="$run/remote.url" url
  url=$(rsh <<'EOF'
f=$(ls -t "$K"/logs/dsh-*.log 2>/dev/null | head -1)
[ -n "$f" ] && grep -o 'https\?://[^ ]*token=[^ ]*' "$f" | tail -1
EOF
) || true
  [ -n "$url" ] || die "no URL with token= in the remote DSH log yet (remote.sh start dsh, then wait)"
  url="http://127.0.0.1:$AIO_TUNNEL_PORT/?${url#*\?}"
  (umask 077 && printf '%s\n' "$url" > "$out")
  echo "saved the remote UI URL to $out (through the tunnel; remote.sh tunnel up)"
}

collect_cmd() {
  local report
  report=$(rsh <<'EOF' | tail -1
cd "$K" && ./kit.sh collect 2>&1 | grep -E '^(secret scan|send back)' >&2; ls -t "$K"/aio-report-*.tar.gz | head -1
EOF
)
  mkdir -p "$run/reports"
  scp -q -o BatchMode=yes "$AIO_REMOTE:$report" "$run/reports/"
  echo "remote report: $run/reports/$(basename "$report")"
  if [ -x "$LOCAL_KIT/kit.sh" ]; then
    (cd "$LOCAL_KIT" && ./kit.sh collect 2>&1 | grep -E '^(secret scan|send back)')
  fi
}

# --- this Mac ------------------------------------------------------------------------------------
local_unpack() { # the kit from dist/, keeping kit.state, local/ (the bundle Desktop installed from), logs
  local tgz
  tgz=$(ls "$here"/dist/aio-trial-kit-*.tar.gz 2>/dev/null | head -1)
  [ -n "$tgz" ] || die "no dist/aio-trial-kit-*.tar.gz"
  rm -rf "$run/.incoming" && mkdir -p "$run/.incoming" "$LOCAL_KIT"
  tar xzf "$tgz" -C "$run/.incoming"
  rm -rf "$LOCAL_KIT/packages"
  cp -R "$run/.incoming/trial-kit/packages" "$LOCAL_KIT/packages"
  cp "$run/.incoming/trial-kit/kit.sh" "$run/.incoming/trial-kit/TRIAL.md" "$run/.incoming/trial-kit/SHA256SUMS" "$LOCAL_KIT/"
  rm -rf "$run/.incoming"
}

desktop_app() { echo "${DSH_DESKTOP_APP:-/Applications/DeepSeek Harness.app}"; }
desktop_host_running() { pgrep -f "dsh-desktop-host/lib/index.js .* $HOME/.dsh/profiles/desktop " >/dev/null 2>&1; }

local_cmd() {
  local sub=${1:-status}
  case $sub in
    launch)
      desktop_host_running && die "DSH Desktop is already running"
      (umask 077 && : > "$run/desktop.out")
      open -a "$(desktop_app)" --stdout "$run/desktop.out" --stderr "$run/desktop.out"
      echo "opened DSH Desktop; its output goes to $run/desktop.out (0600); remote.sh local url saves the UI URL" ;;
    quit)
      osascript -e 'tell application "DeepSeek Harness" to quit'
      for _ in $(seq 1 40); do desktop_host_running || break; sleep 0.5; done
      desktop_host_running && die "DSH Desktop is still running" || echo "DSH Desktop quit" ;;
    url)
      local url src="$run/desktop.out"
      [ "$AIO_LOCAL_ENV" = desktop ] || src=$(ls -t "$LOCAL_KIT"/logs/dsh-*.log 2>/dev/null | head -1)
      url=$(grep -o 'http://127\.0\.0\.1:[0-9]*/[^ ]*token=[^ ]*' "$src" 2>/dev/null | tail -1) || true
      [ -n "$url" ] || die "no URL with token= in ${src:-the DSH log of the kit} yet"
      (umask 077 && printf '%s\n' "$url" > "$run/local.url")
      echo "saved the local UI URL to $run/local.url" ;;
    run)
      [ "$AIO_LOCAL_ENV" != desktop ] || die "local run is for the cli or kit environment; Desktop: remote.sh local launch"
      local envs=()
      [ "$AIO_MOCK" != 1 ] || envs=(DEEPSEEK_BASE_URL="http://127.0.0.1:${AIO_LOCAL_MOCK_PORT:-8141}/v1" DEEPSEEK_API_KEY=mock-key)
      (cd "$LOCAL_KIT" && KIT_ENV="$AIO_LOCAL_ENV" nohup env ${envs[@]+"${envs[@]}"} ./kit.sh start < /dev/null > /dev/null 2>&1 &)
      echo "started ./kit.sh start in $LOCAL_KIT (log in its logs/)" ;;
    halt)
      pkill -TERM -f -- "--patch $LOCAL_KIT/trial.patch.yml" && echo "stopped DSH of $LOCAL_KIT" || echo "no DSH of $LOCAL_KIT running" ;;
    *)
      [ "$sub" = setup ] && { shift; local_unpack; set -- slaver "$AIO_LOCAL_NAME" "$(remote_ip)" --port "$AIO_RELAY_PORT" "$@"; }
      [ -x "$LOCAL_KIT/kit.sh" ] || local_unpack
      [ "$sub" = update ] && { local_unpack; echo "unpacked the kit into $LOCAL_KIT (./kit.sh slaver again to install it)"; return; }
      (cd "$LOCAL_KIT" && KIT_ENV="$AIO_LOCAL_ENV" ./kit.sh "$@") ;;
  esac
}

config_cmd() {
  cat <<EOF
remote: $AIO_REMOTE, kit ~/$AIO_REMOTE_DIR/trial-kit, name $AIO_REMOTE_NAME, IP ${AIO_REMOTE_IP:-(tailscale ip -4 on the remote)}
  standalone relay :$AIO_RELAY_PORT in $AIO_TMUX:$AIO_TMUX_RELAY; server (built-in relay :$AIO_SERVER_RELAY_PORT) in $AIO_TMUX:$AIO_TMUX_WEB
  public URL: ${AIO_REMOTE_PUBLIC_URL:-(from tailscale serve status)}; tunnel 127.0.0.1:$AIO_TUNNEL_PORT; mock model: $AIO_MOCK
local: $AIO_LOCAL_NAME ($AIO_LOCAL_ENV), kit $LOCAL_KIT
  NODE=${NODE:-} PNPM=${PNPM:-}
EOF
}

cmd=${1:-help}
[ $# -gt 0 ] && shift
case $cmd in
  push) push_cmd ;;
  server) server_cmd ;;
  start | stop)
    what=${1:-all}
    case $what in relay | dsh) "remote_$cmd" "$what" ;; all) "remote_$cmd" relay; "remote_$cmd" dsh ;; *) die "$cmd relay|dsh|all" ;; esac ;;
  status) status_cmd ;;
  logs) logs_cmd "${1:-dsh}" "${2:-60}" ;;
  follow) logs_cmd "${1:-relay}" 20 yes ;;
  drops) drops_cmd "${1:-relay}" ;;
  tunnel) tunnel_cmd "${1:-up}" ;;
  url) url_cmd ;;
  collect) collect_cmd ;;
  local) local_cmd "$@" ;;
  config) config_cmd ;;
  *) sed -n '2,36p' "$0"; [ "$cmd" = help ] || exit 2 ;;
esac
