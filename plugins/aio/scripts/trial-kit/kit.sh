#!/usr/bin/env bash
# All-in-one two-machine trial kit (macOS / Linux). See TRIAL.md next to this file.
# Everything it creates stays inside this folder: runtime/ (dsh), home/ (DSH_HOME), relay-run/, logs/;
# the *-desktop commands change only Desktop's profile (desktop-backup/ keeps its patch file as it was).
#
#   ./kit.sh doctor                     check Node, pnpm, and print this machine's LAN addresses
#   ./kit.sh install                    install DSH __DSH_VERSION__ into runtime/ and the plugin from packages/
#   ./kit.sh install-desktop <name> [<relay-ip>]  install the plugin into DeepSeek Harness Desktop (macOS; needs only
#                                       the app) and set its name; with <relay-ip> Desktop runs the relay on <relay-ip>:$RELAY_PORT
#   ./kit.sh desktop-config <name> [<relay-ip>]   change those settings later (Desktop must be quit)
#   ./kit.sh uninstall-desktop          remove the plugin and its settings from Desktop
#   ./kit.sh start <name> [<relay-ip>]  run DSH (web profile) on 127.0.0.1:$PORT; with <relay-ip> it also runs the relay on <relay-ip>:$RELAY_PORT
#   ./kit.sh relay <ip>                 run the standalone relay on <ip>:$RELAY_PORT (no DSH needed)
#   ./kit.sh collect                    pack logs into one file to send back
set -euo pipefail
KIT=$(cd "$(dirname "$0")" && pwd)
# Desktop: the app (DSH_DESKTOP_APP) and the home it uses (DSH_DESKTOP_HOME). An app opened from
# Finder or the Dock does not see a DSH_HOME exported in a shell, so it uses ~/.dsh.
DESKTOP_APP=${DSH_DESKTOP_APP:-/Applications/DeepSeek Harness.app}
DESKTOP_HOME=${DSH_DESKTOP_HOME:-$HOME/.dsh}
DSH_VERSION=__DSH_VERSION__
SCOPE=__SCOPE__
VERSION=__VERSION__
PORT=${PORT:-3100}
RELAY_PORT=${RELAY_PORT:-7400}
# DSH_BIN: an existing dsh (e.g. DSH_BIN=$(command -v dsh)); otherwise install puts one in runtime/.
DSH=${DSH_BIN:-$KIT/runtime/node_modules/.bin/dsh}
export DSH_HOME="${DSH_HOME:-$KIT/home}"
# The profile install/start use. The plugin needs the web interface, so keep web unless you run a
# web-based profile of your own.
DSH_PROFILE=${DSH_PROFILE:-web}
OWN_HOME=no
[ "$DSH_HOME" = "$KIT/home" ] || OWN_HOME=yes   # an existing DSH_HOME (e.g. ~/.dsh): keep its workspaces
PATCH="$KIT/trial.patch.yml"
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

# Unpack the bundle into local/stage and point its @SCOPE dependencies at the tarballs in packages/,
# by absolute file: path. "$@" runs a CommonJS file with Node semantics (node, or Desktop's Electron).
local_bundle() {
  local stage="$KIT/local/stage" bundle="$PKG/$SCOPE-dsh-aio-bundle-$VERSION.tgz"
  rm -rf "$KIT/local" && mkdir -p "$stage"
  tar xzf "$bundle" -C "$stage"
  cat > "$KIT/local/rewrite.cjs" <<'JS'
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
  "$@" "$KIT/local/rewrite.cjs" "$stage/package/package.json" "$PKG" "$SCOPE" "$VERSION"
}

install() {
  doctor
  if [ -n "${DSH_BIN:-}" ]; then
    [ -x "$DSH" ] || die "DSH_BIN=$DSH is not an executable dsh"
    echo "› using the existing dsh $DSH ($("$DSH" --version 2>&1))"
  elif [ ! -x "$DSH" ]; then
    echo "› installing @deepseek-ai/dsh@$DSH_VERSION into $KIT/runtime"
    # pnpm, with the install scripts of DSH's native dependencies allowed (terminal, FFI, subprocess helper).
    mkdir -p "$KIT/runtime"
    echo '{ "name": "aio-trial-runtime", "private": true }' > "$KIT/runtime/package.json"
    printf '%s\n' 'packages: []' 'allowBuilds:' "  '@deepseek-ai/dsh-subprocess-local': true" '  koffi: true' '  node-pty: true' '  protobufjs: true' \
      > "$KIT/runtime/pnpm-workspace.yaml"
    (cd "$KIT/runtime" && pnpm add -w "@deepseek-ai/dsh@$DSH_VERSION")
  fi
  [ "$("$DSH" --version 2>/dev/null | tr -d 'v ')" = "$DSH_VERSION" ] || echo "kit: note: dsh --version is $("$DSH" --version 2>&1); the kit was tried with $DSH_VERSION (the plugin accepts >=0.2.1-rc.5 <0.3.0)"
  # The bundle names its three packages by version (as published). Nothing is on npm yet, so point
  # them at the tarballs in this folder, on this machine's path, and install that bundle.
  local_bundle node
  (cd "$KIT/local" && npm pack ./stage/package --silent >/dev/null)
  rm -rf "$KIT/local/stage"
  echo "› installing the plugin into $DSH_HOME (profile $DSH_PROFILE)"
  "$DSH" plugin --profile "$DSH_PROFILE" add "$KIT/local/$SCOPE-dsh-aio-bundle-$VERSION.tgz"
  echo "done. Next: ./kit.sh start <name> [<relay-ip>]"
}

start() {
  local name=${1:-} relay_ip=${2:-} enabled=false
  [ -n "$name" ] || die "usage: ./kit.sh start <name> [<relay-ip>]"
  [ -x "$DSH" ] || die "run ./kit.sh install first (or set DSH_BIN to an existing dsh)"
  mkdir -p "$DSH_HOME"
  [ -n "$relay_ip" ] && enabled=true
  {
    # The kit's own home gets its workspace folder inside the kit; an existing home keeps its own.
    [ "$OWN_HOME" = yes ] || printf '%s\n' '- id: workspace-controller' '  config:' "    documentsDirectory: '$DSH_HOME/documents'"
    cat <<EOF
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
  } > "$PATCH"
  [ -n "${DEEPSEEK_API_KEY:-}" ] || echo "kit: note: DEEPSEEK_API_KEY is not set; set the model key in DSH's settings, or the agent cannot answer"
  local log="$KIT/logs/dsh-$name.log"
  echo "› DSH '$name' (profile $DSH_PROFILE, home $DSH_HOME) on http://127.0.0.1:$PORT (log: $log)${relay_ip:+; relay ws://$relay_ip:$RELAY_PORT/aio-relay/v1}"
  echo "  open the URL with token= printed below; Ctrl-C stops"
  "$DSH" "$DSH_PROFILE" --patch "$PATCH" --host 127.0.0.1 --port "$PORT" --no-open 2>&1 | tee -a "$log"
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
    echo "== DSH_HOME $DSH_HOME, profile $DSH_PROFILE"
    [ -f "$PATCH" ] && { echo "== trial.patch.yml"; cat "$PATCH"; }
    echo "== LAN"; lan_ips
  } > "$KIT/logs/env.txt" 2>&1
  # An existing home or Desktop: copy only the plugin's install logs and its storage, never sessions.
  copy_home() { # <home> <profile> <dir under logs/>
    rm -rf "$KIT/logs/$3"
    [ -d "$1/profiles/$2/.plugin-manager/logs" ] || [ -f "$1/storages/aio.json" ] || return 0
    mkdir -p "$KIT/logs/$3"
    [ -d "$1/profiles/$2/.plugin-manager/logs" ] && cp -R "$1/profiles/$2/.plugin-manager/logs" "$KIT/logs/$3/plugin-manager"
    [ -f "$1/storages/aio.json" ] && cp "$1/storages/aio.json" "$KIT/logs/$3/"
    return 0
  }
  if [ "$OWN_HOME" = yes ]; then copy_home "$DSH_HOME" "$DSH_PROFILE" home; else rm -rf "$KIT/logs/home"; fi
  if [ "$(uname -s)" = Darwin ] && [ -f "$DESKTOP_HOME/profiles/desktop/package.json" ]; then copy_home "$DESKTOP_HOME" desktop desktop; fi
  (cd "$KIT" && {
    find logs -type f ! -name files.txt ! -name 'secret-scan.txt'
    if [ "$OWN_HOME" = no ]; then
      [ -d "home/profiles/$DSH_PROFILE/.plugin-manager/logs" ] && find "home/profiles/$DSH_PROFILE/.plugin-manager/logs" -type f
      [ -d home/storages ] && find home/storages -maxdepth 1 -name 'aio.json'
      [ -d home/sessions ] && find home/sessions -type f
    fi
    true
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

# --- DeepSeek Harness Desktop (macOS) --------------------------------------------------------
# Desktop owns $DESKTOP_HOME/profiles/desktop; only the CLI inside the app may change its plugins,
# and only while the app is not running. Nothing here needs a system node, npm or pnpm: JavaScript
# runs on the app's Electron in Node mode, the tarball is repacked with the system tar.
desktop_exe() { echo "$DESKTOP_APP/Contents/MacOS/DeepSeek Harness"; }
desktop_cli() { echo "$DESKTOP_APP/Contents/Resources/runtime/cli/bin/dsh"; }

desktop_running() {
  # The app process and its Host child run the app's executable; the app's own CLI does too
  # (…/dsh-desktop-host/lib/cli.js) and does not count.
  local pattern
  pattern="^$(desktop_exe | sed 's/[][\.*^$()+?{}|]/\\&/g')( |$)"
  pgrep -lf "$pattern" 2>/dev/null | grep -v 'dsh-desktop-host/lib/cli\.js' | grep -q .
}

desktop_check() {
  [ "$(uname -s)" = Darwin ] || die "install-desktop is for macOS; on Linux use ./kit.sh install"
  [ -x "$(desktop_exe)" ] && [ -x "$(desktop_cli)" ] \
    || die "DeepSeek Harness Desktop not found at '$DESKTOP_APP' (set DSH_DESKTOP_APP=/path/to/DeepSeek Harness.app)"
  local version
  version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$DESKTOP_APP/Contents/Info.plist" 2>/dev/null || echo '?')
  echo "› Desktop $version at $DESKTOP_APP; home $DESKTOP_HOME"
  if desktop_running; then
    die "DeepSeek Harness Desktop is running. Quit it completely (Cmd+Q; closing the window only hides it), then run this again."
  fi
  [ -f "$DESKTOP_HOME/profiles/desktop/package.json" ] \
    || die "Desktop's profile is not initialized in $DESKTOP_HOME/profiles/desktop. Open DeepSeek Harness once, quit it with Cmd+Q, then run this again. (If Desktop uses another home, set DSH_DESKTOP_HOME.)"
}

# Desktop has no --patch and no settings form for this plugin, so the trial settings go into the
# profile's own patch layer, $DESKTOP_HOME/profiles/desktop/cordis.patch.yml (an earlier aio entry
# is replaced; the rest of the file, which Desktop also writes, is kept).
desktop_patch() { # set <name> <relay-ip> | remove
  local file="$DESKTOP_HOME/profiles/desktop/cordis.patch.yml"
  # The first time, keep a copy of the file as it was (in this folder, not in Desktop's profile).
  [ -f "$KIT/desktop-backup/cordis.patch.yml" ] || { mkdir -p "$KIT/desktop-backup" && cp "$file" "$KIT/desktop-backup/cordis.patch.yml"; }
  local enabled=false
  [ -n "${3:-}" ] && enabled=true
  ELECTRON_RUN_AS_NODE=1 "$(desktop_exe)" - "$file" "$1" "${2:-}" "$enabled" "${3:-127.0.0.1}" "$RELAY_PORT" <<'JS'
const fs = require('node:fs')
const [file, mode, name, enabled, host, port] = process.argv.slice(2)
const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n') : []
const kept = []
let skip = false
for (const line of lines) {
  if (/^\S/.test(line)) skip = /^-\s+id:\s*['"]?aio['"]?\s*$/.test(line) || line.startsWith('# aio-trial-kit')
  if (!skip) kept.push(line)
}
while (kept.length > 0 && kept.at(-1).trim() === '') kept.pop()
if (mode === 'set') {
  kept.push('# aio-trial-kit: All-in-one trial settings (./kit.sh desktop-config changes them, uninstall-desktop removes them)',
    '- id: aio', '  config:', `    machineName: ${JSON.stringify(name)}`, '    allowInsecureTransport: true', '    relayServer:',
    `      enabled: ${enabled}`, `      host: ${JSON.stringify(host)}`, `      port: ${Number(port)}`,
    "      tlsCertFile: ''", "      tlsKeyFile: ''", "      publicUrl: ''")
}
fs.writeFileSync(file, kept.join('\n') + '\n')
JS
}

desktop_has_plugin() {
  grep -q "\"@$SCOPE/dsh-aio-bundle\"" "$DESKTOP_HOME/profiles/desktop/package.json"
}

desktop_config() {
  [ -n "${1:-}" ] || die "usage: ./kit.sh desktop-config <name> [<relay-ip>]"
  desktop_check
  desktop_has_plugin || die "the plugin is not installed in Desktop; run ./kit.sh install-desktop <name> [<relay-ip>]"
  desktop_settings "$@"
}

desktop_settings() {
  local name=$1 relay_ip=${2:-}
  desktop_patch set "$name" "$relay_ip"
  echo "› Desktop settings: machineName '$name', allowInsecureTransport true, relay $([ -n "$relay_ip" ] && echo "on ws://$relay_ip:$RELAY_PORT/aio-relay/v1" || echo off)"
  echo "  (in $DESKTOP_HOME/profiles/desktop/cordis.patch.yml)"
}

install_desktop() {
  local name=${1:-} relay_ip=${2:-}
  [ -n "$name" ] || die "usage: ./kit.sh install-desktop <name> [<relay-ip>]"
  desktop_check
  local out="$KIT/local/$SCOPE-dsh-aio-bundle-$VERSION.tgz"
  local_bundle env ELECTRON_RUN_AS_NODE=1 "$(desktop_exe)"
  (cd "$KIT/local/stage" && COPYFILE_DISABLE=1 tar czf "$out" package)
  rm -rf "$KIT/local/stage"
  echo "› installing the plugin into Desktop (profile desktop)"
  DSH_HOME="$DESKTOP_HOME" "$(desktop_cli)" plugin --profile desktop add "$out"
  desktop_settings "$name" "$relay_ip"
  echo "done. Keep this folder: Desktop's profile installs the plugin's packages from it by path."
  echo "Open DeepSeek Harness → 多机合一 (see TRIAL.md)."
}

uninstall_desktop() {
  desktop_check
  desktop_patch remove
  if desktop_has_plugin; then
    echo "› removing the plugin from Desktop (profile desktop)"
    DSH_HOME="$DESKTOP_HOME" "$(desktop_cli)" plugin --profile desktop remove "@$SCOPE/dsh-aio-bundle"
  fi
  echo "done. Pairings and the relay key stay in $DESKTOP_HOME (storages/aio.json, credentials); reopen Desktop."
}

case ${1:-} in
  doctor) doctor ;;
  install) install ;;
  install-desktop) shift; install_desktop "$@" ;;
  desktop-config) shift; desktop_config "$@" ;;
  uninstall-desktop) uninstall_desktop ;;
  start) shift; start "$@" ;;
  relay) shift; relay "$@" ;;
  collect) collect ;;
  *) sed -n '2,14p' "$0"; exit 2 ;;
esac
