#!/usr/bin/env bash
# All-in-one two-machine trial kit (macOS / Linux). See TRIAL.md next to this file.
# Everything it creates stays inside this folder: runtime/ (dsh), home/ (DSH_HOME), relay-run/, logs/.
#
#   ./kit.sh doctor                     check Node, pnpm, and print this machine's LAN addresses
#   ./kit.sh install                    install DSH __DSH_VERSION__ into runtime/ and the plugin from packages/
#   ./kit.sh start <name> [<relay-ip>]  run DSH (web profile) on 127.0.0.1:$PORT; with <relay-ip> it also runs the relay on <relay-ip>:$RELAY_PORT
#   ./kit.sh relay <ip>                 run the standalone relay on <ip>:$RELAY_PORT (no DSH needed)
#   ./kit.sh collect                    pack logs into one file to send back
set -euo pipefail
KIT=$(cd "$(dirname "$0")" && pwd)
DSH_VERSION=__DSH_VERSION__
SCOPE=__SCOPE__
VERSION=__VERSION__
PORT=${PORT:-3100}
RELAY_PORT=${RELAY_PORT:-7400}
DSH="$KIT/runtime/node_modules/.bin/dsh"
export DSH_HOME="${DSH_HOME:-$KIT/home}"
PKG="$KIT/packages"
mkdir -p "$KIT/logs"

die() { echo "kit: $*" >&2; exit 1; }

lan_ips() {
  if command -v ip >/dev/null 2>&1; then ip -4 -o addr show scope global | awk '{print $2": "$4}' | sed 's#/.*##'
  elif command -v ifconfig >/dev/null 2>&1; then ifconfig | awk '/^[a-z]/{i=$1} /inet /&&$2!="127.0.0.1"{print i" "$2}'
  fi
}

doctor() {
  command -v node >/dev/null || die "Node.js not found; install Node 24 LTS (DSH needs ^22.19 or >=24)"
  node -e 'const [a,b]=process.versions.node.split(".").map(Number); if(!(a>=24||(a===22&&b>=19))){console.error("kit: Node "+process.versions.node+" is too old; DSH needs ^22.19 or >=24");process.exit(1)}'
  command -v pnpm >/dev/null || die "pnpm not found; DSH installs plugins with pnpm: corepack enable && corepack prepare pnpm@11.28.5 --activate (or npm i -g pnpm@11)"
  echo "node $(node -v)  pnpm $(pnpm -v)  $(uname -sm)"
  echo "LAN addresses of this machine:"; lan_ips | sed 's/^/  /'
}

install() {
  doctor
  if [ ! -x "$DSH" ]; then
    echo "› installing @deepseek-ai/dsh@$DSH_VERSION into $KIT/runtime"
    # pnpm, with the install scripts of DSH's native dependencies allowed (terminal, FFI, subprocess helper).
    mkdir -p "$KIT/runtime"
    echo '{ "name": "aio-trial-runtime", "private": true }' > "$KIT/runtime/package.json"
    printf '%s\n' 'packages: []' 'allowBuilds:' "  '@deepseek-ai/dsh-subprocess-local': true" '  koffi: true' '  node-pty: true' '  protobufjs: true' \
      > "$KIT/runtime/pnpm-workspace.yaml"
    (cd "$KIT/runtime" && pnpm add -w "@deepseek-ai/dsh@$DSH_VERSION")
  fi
  [ "$("$DSH" --version 2>/dev/null | tr -d 'v ')" = "$DSH_VERSION" ] || echo "kit: warning: dsh --version is $("$DSH" --version 2>&1), expected $DSH_VERSION"
  # The bundle names its three packages by version (as published). Nothing is on npm yet, so point
  # them at the tarballs in this folder, on this machine's path, and install that bundle.
  local stage="$KIT/local/stage" bundle="$PKG/$SCOPE-dsh-aio-bundle-$VERSION.tgz"
  rm -rf "$KIT/local" && mkdir -p "$stage"
  tar xzf "$bundle" -C "$stage"
  node - "$stage/package/package.json" "$PKG" "$SCOPE" "$VERSION" <<'JS'
const fs = require('node:fs'), path = require('node:path')
const [file, dir, scope, version] = process.argv.slice(2)
const pkg = JSON.parse(fs.readFileSync(file, 'utf8'))
for (const name of Object.keys(pkg.dependencies ?? {})) {
  if (!name.startsWith(`@${scope}/`)) continue
  const tgz = path.join(dir, `${scope}-${name.split('/')[1]}-${version}.tgz`)
  if (!fs.existsSync(tgz)) { console.error(`kit: missing ${tgz}`); process.exit(1) }
  pkg.dependencies[name] = `file:${tgz}`
}
fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n')
JS
  (cd "$KIT/local" && npm pack ./stage/package --silent >/dev/null)
  rm -rf "$stage"
  echo "› installing the plugin into $DSH_HOME (profile web)"
  "$DSH" plugin --profile web add "$KIT/local/$SCOPE-dsh-aio-bundle-$VERSION.tgz"
  echo "done. Next: ./kit.sh start <name> [<relay-ip>]"
}

start() {
  local name=${1:-} relay_ip=${2:-} enabled=false
  [ -n "$name" ] || die "usage: ./kit.sh start <name> [<relay-ip>]"
  [ -x "$DSH" ] || die "run ./kit.sh install first"
  mkdir -p "$DSH_HOME"
  [ -n "$relay_ip" ] && enabled=true
  cat > "$DSH_HOME/trial.patch.yml" <<EOF
- id: workspace-controller
  config:
    documentsDirectory: '$DSH_HOME/documents'
- id: aio
  config:
    machineName: '$name'
    allowInsecureTransport: true
    relayServer:
      enabled: $enabled
      host: '${relay_ip:-127.0.0.1}'
      port: $RELAY_PORT
      tlsCertFile: ''
      tlsKeyFile: ''
      publicUrl: ''
EOF
  [ -n "${DEEPSEEK_API_KEY:-}" ] || echo "kit: note: DEEPSEEK_API_KEY is not set; set the model key in DSH's settings, or the agent cannot answer"
  local log="$KIT/logs/dsh-$name.log"
  echo "› DSH '$name' on http://127.0.0.1:$PORT (log: $log)${relay_ip:+; relay ws://$relay_ip:$RELAY_PORT/aio-relay/v1}"
  echo "  open the URL with token= printed below; Ctrl-C stops"
  "$DSH" web --patch "$DSH_HOME/trial.patch.yml" --host 127.0.0.1 --port "$PORT" --no-open 2>&1 | tee -a "$log"
}

relay() {
  local ip=${1:-}
  [ -n "$ip" ] || die "usage: ./kit.sh relay <ip of this machine that the others can reach>"
  local run="$KIT/relay-run" tgz="$PKG/$SCOPE-dsh-aio-relay-$VERSION.tgz"
  if [ ! -x "$run/node_modules/.bin/dsh-aio-relay" ]; then
    npm install --prefix "$run" --no-audit --no-fund "$tgz"
  fi
  [ -f "$KIT/relay.key" ] || node -e 'const f=process.argv[1];require("node:fs").writeFileSync(f,"aiorelay_"+require("node:crypto").randomBytes(32).toString("base64url")+"\n",{mode:0o600})' "$KIT/relay.key"
  echo "› relay address: ws://$ip:$RELAY_PORT/aio-relay/v1"
  echo "› access key:    $(cat "$KIT/relay.key")"
  echo "  (log: $KIT/logs/relay.log; Ctrl-C stops)"
  "$run/node_modules/.bin/dsh-aio-relay" --host "$ip" --port "$RELAY_PORT" --key-file "$KIT/relay.key" --allow-insecure 2>&1 | tee -a "$KIT/logs/relay.log"
}

collect() {
  local out
  out="$KIT/aio-report-$(hostname -s 2>/dev/null || hostname)-$(date +%Y%m%d-%H%M%S).tar.gz"
  local list="$KIT/logs/files.txt"
  {
    echo "== $(uname -a)"; echo "node $(node -v 2>&1)  pnpm $(pnpm -v 2>&1)  dsh $("$DSH" --version 2>&1 || true)"
    [ -f "$DSH_HOME/trial.patch.yml" ] && { echo "== patch.yml"; cat "$DSH_HOME/trial.patch.yml"; }
    echo "== LAN"; lan_ips
  } > "$KIT/logs/env.txt" 2>&1
  (cd "$KIT" && {
    find logs -type f ! -name files.txt
    [ -d home/profiles/web/.plugin-manager/logs ] && find home/profiles/web/.plugin-manager/logs -type f
    [ -d home/storages ] && find home/storages -maxdepth 1 -name 'aio.json'
    [ -d home/sessions ] && find home/sessions -type f
  } > "$list")
  # No secrets: .credentials.yaml and relay.key are never included. Check that nothing else carries one.
  (cd "$KIT" && node - "$list" <<'JS'
const fs = require('node:fs'), zlib = require('node:zlib')
const found = []
for (const file of fs.readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean)) {
  let data = fs.readFileSync(file)
  if (file.endsWith('.zstd') && zlib.zstdDecompressSync) { try { data = zlib.zstdDecompressSync(data) } catch {} }
  const text = data.toString('utf8')
  if (/\baio_[A-Za-z0-9_-]{43}\b/.test(text)) found.push(`${file}: pairing token`)
  if (/\baiorelay_[A-Za-z0-9_-]{43}\b/.test(text)) found.push(`${file}: relay access key`)
}
console.log(found.length === 0 ? 'secret scan: no pairing token or relay key in logs, sessions, or storage' : `secret scan: FOUND\n  ${found.join('\n  ')}`)
JS
  ) | tee "$KIT/logs/secret-scan.txt"
  echo "$KIT/logs/secret-scan.txt" | sed "s#^$KIT/##" >> "$list"
  (cd "$KIT" && tar czf "$out" -T "$list")
  echo "send back: $out"
}

case ${1:-} in
  doctor) doctor ;;
  install) install ;;
  start) shift; start "$@" ;;
  relay) shift; relay "$@" ;;
  collect) collect ;;
  *) sed -n '2,10p' "$0"; exit 2 ;;
esac
