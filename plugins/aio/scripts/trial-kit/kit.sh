#!/usr/bin/env bash
# All-in-one trial kit (macOS / Linux; not Windows). See TRIAL.md next to this file.
#
# Modes (what this machine does):
#   ./kit.sh relay [--port N] [--host IP] [--background]
#                                   only the standalone relay; needs a Node runtime, no DSH
#   ./kit.sh server <name> <lan-ip> [--port N]
#                                   DSH + the plugin, and the plugin's built-in relay on <lan-ip>:N (default 7400)
#   ./kit.sh slaver <name> <relay-ip> [--port N]
#                                   DSH + the plugin, connecting to a relay that runs on <relay-ip>:N
# Afterwards:
#   ./kit.sh start                  start DSH again with the saved settings (CLI; Desktop: open the app)
#                                   --public-url URL (server/slaver/config/start): DSH is opened through a proxy
#                                   such as `tailscale serve` at URL; passed as --public-url and --trusted-host
#   ./kit.sh status                 what is installed here, and whether it is running
#   ./kit.sh config [--name N] [--ip IP] [--port N]   change the name or the relay later
#   ./kit.sh stop                   stop a relay started with --background
#   ./kit.sh uninstall              remove the plugin and its settings (and the relay) again
#   ./kit.sh doctor                 which environment and mode this machine uses, and what is missing
#   ./kit.sh collect                pack logs into one file to send back
#
# Where DSH runs (picked automatically; override with --env desktop|cli|kit or KIT_ENV):
#   desktop  DeepSeek Harness Desktop (macOS): the app's own runtime, its desktop profile
#   cli      an existing dsh command (DSH_BIN, else dsh on PATH; DSH_HOME, DSH_PROFILE)
#   kit      DSH __DSH_VERSION__ installed into runtime/ in this folder (needs Node and pnpm)
# NODE=/path/to/node, PNPM=/path/to/pnpm(.mjs): use these instead of the ones on PATH (a pnpm.mjs runs with
# NODE); recorded in kit.state like the rest.
# Everything the kit creates stays in this folder (runtime/, home/, relay-run/, logs/, kit.state);
# Desktop's profile is changed only by the plugin install and its cordis.patch.yml entry.
set -euo pipefail
KIT=$(cd "$(dirname "$0")" && pwd)
DSH_VERSION=__DSH_VERSION__
SCOPE=__SCOPE__
VERSION=__VERSION__
PKG="$KIT/packages"
STATE="$KIT/kit.state"
RELAY_STATE="$KIT/relay-run/relay.state"
BUNDLE="$KIT/local/$SCOPE-dsh-aio-bundle-$VERSION.tgz"

die() { echo "kit: $*" >&2; exit 1; }
note() { echo "kit: note: $*" >&2; }

case "$(uname -s)" in
  Darwin | Linux) ;;
  MINGW* | MSYS* | CYGWIN* | Windows*)
    die "Windows is not supported by this trial kit (macOS and Linux only). On Windows, use WSL 2 (Linux) or another machine." ;;
  *) die "$(uname -s) is not supported by this trial kit (macOS and Linux only)" ;;
esac
OS=$(uname -s)
mkdir -p "$KIT/logs"

# --- arguments ---------------------------------------------------------------------------------
ARGS=()
OPT_ENV=${KIT_ENV:-} OPT_PORT='' OPT_UI_PORT='' OPT_HOST='' OPT_NAME='' OPT_IP='' OPT_PUBLIC_URL='' NO_START=no BACKGROUND=no
CMD=${1:-help}
[ $# -gt 0 ] && shift
while [ $# -gt 0 ]; do
  case $1 in
    --env | --port | --ui-port | --host | --name | --ip | --public-url)
      [ $# -ge 2 ] || die "$1 needs a value"
      case $1 in
        --env) OPT_ENV=$2 ;; --port) OPT_PORT=$2 ;; --ui-port) OPT_UI_PORT=$2 ;;
        --host) OPT_HOST=$2 ;; --name) OPT_NAME=$2 ;; --ip) OPT_IP=$2 ;; --public-url) OPT_PUBLIC_URL=$2 ;;
      esac
      shift 2 ;;
    --env=* | --port=* | --ui-port=* | --host=* | --name=* | --ip=* | --public-url=*)
      v=${1#*=}
      case $1 in
        --env=*) OPT_ENV=$v ;; --port=*) OPT_PORT=$v ;; --ui-port=*) OPT_UI_PORT=$v ;;
        --host=*) OPT_HOST=$v ;; --name=*) OPT_NAME=$v ;; --ip=*) OPT_IP=$v ;; --public-url=*) OPT_PUBLIC_URL=$v ;;
      esac
      shift ;;
    --no-start) NO_START=yes; shift ;;
    --background) BACKGROUND=yes; shift ;;
    -h | --help) CMD=help; shift ;;
    --*) die "unknown option $1 (./kit.sh help)" ;;
    *) ARGS+=("$1"); shift ;;
  esac
done
arg() { # <index>: the nth positional argument, or empty
  local i=$1
  [ "${#ARGS[@]}" -gt "$i" ] && echo "${ARGS[$i]}" || true
}
case $OPT_ENV in '' | desktop | cli | kit) ;; *) die "--env must be desktop, cli or kit" ;; esac
for p in "$OPT_PORT" "$OPT_UI_PORT"; do
  case $p in '') ;; *[!0-9]*) die "port '$p' is not a number" ;; esac
done

# --- saved settings ----------------------------------------------------------------------------
# kit.state: where DSH runs and what this machine does; written by server/slaver/install.
S_ENV='' S_MODE='' S_NAME='' S_IP='' S_RELAY_PORT='' S_UI_PORT='' S_DSH_BIN='' S_DSH_HOME='' S_DSH_PROFILE='' S_PUBLIC_URL=''
S_DESKTOP_APP='' S_DESKTOP_HOME='' S_NODE='' S_PNPM=''
# shellcheck source=/dev/null
[ -f "$STATE" ] && . "$STATE"
R_HOST='' R_PORT=''
# shellcheck source=/dev/null
[ -f "$RELAY_STATE" ] && . "$RELAY_STATE"

save_state() {
  local DSH_BIN=''
  [ "${ENV:-}" != cli ] || DSH_BIN=$DSH
  {
    echo "# written by ./kit.sh; ./kit.sh config changes it"
    for k in ENV MODE NAME IP RELAY_PORT UI_PORT DSH_BIN DSH_HOME DSH_PROFILE DESKTOP_APP DESKTOP_HOME PUBLIC_URL NODE PNPM; do
      eval "printf 'S_%s=%q\n' $k \"\${$k:-}\""
    done
  } > "$STATE"
}

# NODE / PNPM: put them first on PATH (as node and pnpm) for the kit and for the dsh it starts.
NODE=${NODE:-$S_NODE} PNPM=${PNPM:-$S_PNPM}
if [ -n "$NODE" ] || [ -n "$PNPM" ]; then
  shim="$KIT/.shim"
  rm -rf "$shim" && mkdir -p "$shim"
  if [ -n "$NODE" ]; then
    [ -x "$NODE" ] || die "NODE=$NODE is not an executable"
    ln -s "$NODE" "$shim/node"
  fi
  if [ -n "$PNPM" ]; then
    [ -f "$PNPM" ] || die "PNPM=$PNPM not found"
    case $PNPM in
      *.mjs | *.cjs | *.js) printf '#!/bin/sh\nexec %q %q "$@"\n' "${NODE:-node}" "$PNPM" > "$shim/pnpm"; chmod +x "$shim/pnpm" ;;
      *) ln -s "$PNPM" "$shim/pnpm" ;;
    esac
  fi
  PATH="$shim:$PATH"; export PATH
fi

UI_PORT=${OPT_UI_PORT:-${PORT:-${S_UI_PORT:-3100}}}
RELAY_PORT=${OPT_PORT:-${RELAY_PORT:-${S_RELAY_PORT:-7400}}}
PUBLIC_URL=${OPT_PUBLIC_URL:-$S_PUBLIC_URL}
case $PUBLIC_URL in '' | http://* | https://*) ;; *) die "--public-url must start with http:// or https://" ;; esac

# Which build of the packages this folder holds. A newer kit unpacked over an older one keeps home/,
# kit.state and relay.key, and must replace the installed plugin and relay, which carry the same version.
pkg_stamp() { cksum < "$KIT/SHA256SUMS" 2>/dev/null | awk '{print $1}'; }

# --- versions ------------------------------------------------------------------------------------
# The plugin accepts DSH >=0.2.1-rc.5 <0.3.0.
version_ok() {
  local v=${1#v} core pre ma mi pa n
  core=${v%%-*}; pre=${v#"$core"}; pre=${pre#-}
  IFS=. read -r ma mi pa <<EOF
$core
EOF
  [ "$ma" = 0 ] && [ "$mi" = 2 ] || return 1
  case $pa in '' | *[!0-9]*) return 1 ;; esac
  [ "$pa" -gt 1 ] && return 0
  [ "$pa" -eq 1 ] || return 1
  [ -z "$pre" ] && return 0
  case $pre in rc.*) n=${pre#rc.}; case $n in '' | *[!0-9]*) return 1 ;; esac; [ "$n" -ge 5 ] ;; *) return 1 ;; esac
}

# --- Desktop (macOS) -----------------------------------------------------------------------------
# The app (DSH_DESKTOP_APP) and the home it uses (DSH_DESKTOP_HOME). An app opened from Finder or the
# Dock does not see a DSH_HOME exported in a shell, so it uses ~/.dsh.
find_desktop_app() {
  local a
  for a in "${DSH_DESKTOP_APP:-}" "$S_DESKTOP_APP" "/Applications/DeepSeek Harness.app" "$HOME/Applications/DeepSeek Harness.app"; do
    [ -n "$a" ] && [ -x "$a/Contents/MacOS/DeepSeek Harness" ] && { echo "$a"; return 0; }
  done
  return 1
}
DESKTOP_APP=''
[ "$OS" = Darwin ] && DESKTOP_APP=$(find_desktop_app || true)
DESKTOP_HOME=${DSH_DESKTOP_HOME:-${S_DESKTOP_HOME:-$HOME/.dsh}}
DESKTOP_HOME=$(cd "$DESKTOP_HOME" 2>/dev/null && pwd || echo "$DESKTOP_HOME")
desktop_exe() { echo "$DESKTOP_APP/Contents/MacOS/DeepSeek Harness"; }
desktop_cli() { echo "$DESKTOP_APP/Contents/Resources/runtime/cli/bin/dsh"; }
desktop_version() { /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$DESKTOP_APP/Contents/Info.plist" 2>/dev/null || echo '?'; }
desktop_profile() { echo "$DESKTOP_HOME/profiles/desktop"; }

desktop_running() {
  # Desktop runs a Host process, the app's executable on …/dsh-desktop-host/lib/index.js with the
  # profile directory among its arguments. Only an instance on this home counts (another one, on another
  # home, does not touch this profile).
  local exe line
  exe=$(desktop_exe)
  while IFS= read -r line; do
    case $line in
      *"$exe --expose-internals "*dsh-desktop-host/lib/index.js*" $(desktop_profile) "*) return 0 ;;
    esac
  done <<EOF
$(ps -axww -o command= 2>/dev/null)
EOF
  return 1
}

desktop_check() { # [quiet]: the app exists, is quit, and its profile is initialized
  [ -n "$DESKTOP_APP" ] || die "DeepSeek Harness Desktop not found (set DSH_DESKTOP_APP=/path/to/DeepSeek Harness.app, or use --env cli|kit)"
  [ -x "$(desktop_cli)" ] || die "'$DESKTOP_APP' has no runtime/cli/bin/dsh; is it DeepSeek Harness Desktop?"
  [ -n "${1:-}" ] || echo "› Desktop $(desktop_version) at $DESKTOP_APP; home $DESKTOP_HOME"
  if desktop_running; then
    die "DeepSeek Harness Desktop is running. Quit it completely (Cmd+Q; closing the window only hides it), then run this again."
  fi
  [ -f "$(desktop_profile)/package.json" ] \
    || die "Desktop's profile is not initialized in $(desktop_profile). Open DeepSeek Harness once, quit it with Cmd+Q, then run this again. (If Desktop uses another home, set DSH_DESKTOP_HOME.)"
}

# --- environment ---------------------------------------------------------------------------------
# DSH installed into runtime/: pnpm links runtime/node_modules/.bin/dsh. Where that link is missing (seen on
# a Linux install), runtime/dsh runs the package's own bin with node instead.
KIT_DSH="$KIT/runtime/node_modules/.bin/dsh"
find_kit_dsh() {
  [ -x "$KIT/runtime/node_modules/.bin/dsh" ] && { KIT_DSH="$KIT/runtime/node_modules/.bin/dsh"; return 0; }
  [ -x "$KIT/runtime/dsh" ] && { KIT_DSH="$KIT/runtime/dsh"; return 0; }
  local pkg="$KIT/runtime/node_modules/@deepseek-ai/dsh" bin
  [ -f "$pkg/package.json" ] && command -v node >/dev/null 2>&1 || return 1
  bin=$(node -e 'const fs=require("node:fs"),path=require("node:path");const dir=fs.realpathSync(process.argv[1]);const b=require(path.join(dir,"package.json")).bin;const rel=typeof b==="string"?b:b&&b.dsh;if(!rel)process.exit(1);console.log(path.join(dir,rel))' "$pkg") || return 1
  [ -f "$bin" ] || return 1
  printf '#!/bin/sh\n# written by kit.sh: pnpm did not link node_modules/.bin/dsh\nexec node %q "$@"\n' "$bin" > "$KIT/runtime/dsh"
  chmod +x "$KIT/runtime/dsh"
  KIT_DSH="$KIT/runtime/dsh"
}
find_kit_dsh || true
# An existing dsh: DSH_BIN, else the one recorded, else dsh on PATH unless it is Desktop's own.
path_dsh() {
  local d real
  d=$(command -v dsh 2>/dev/null) || return 1
  real=$(cd "$(dirname "$d")" && pwd -P)/$(basename "$d")
  [ -L "$d" ] && real=$(readlink "$d")
  case $real in *.app/Contents/*) return 1 ;; esac
  echo "$d"
}

ENV_WHY=''
detect_env() {
  if [ -n "$OPT_ENV" ]; then ENV=$OPT_ENV; ENV_WHY='chosen with --env / KIT_ENV'; return; fi
  if [ -n "$S_ENV" ]; then ENV=$S_ENV; ENV_WHY="recorded in kit.state by an earlier install"; return; fi
  if [ -n "${DSH_BIN:-}" ]; then ENV=cli; ENV_WHY='DSH_BIN is set'; return; fi
  if [ -x "$KIT_DSH" ]; then ENV=kit; ENV_WHY='DSH is already installed in runtime/'; return; fi
  if [ -n "$DESKTOP_APP" ]; then
    if version_ok "$(desktop_version)"; then ENV=desktop; ENV_WHY="found DeepSeek Harness Desktop $(desktop_version)"; return; fi
    note "Desktop $(desktop_version) is outside >=0.2.1-rc.5 <0.3.0; not using it"
  fi
  local d v
  if d=$(path_dsh); then
    v=$("$d" --version 2>/dev/null | tr -d 'v ' || true)
    if version_ok "$v"; then ENV=cli; ENV_WHY="found dsh $v at $d"; return; fi
    note "dsh at $d is version '${v:-?}', outside >=0.2.1-rc.5 <0.3.0; not using it"
  fi
  ENV=kit; ENV_WHY="no DSH found; the kit installs DSH $DSH_VERSION into runtime/"
}

# Fill DSH, DSH_HOME, DSH_PROFILE for the cli and kit environments.
resolve_cli() {
  case $ENV in
    cli)
      DSH=${DSH_BIN:-${S_DSH_BIN:-}}
      [ -n "$DSH" ] || DSH=$(path_dsh || true)
      [ -n "$DSH" ] || die "no dsh found for --env cli; set DSH_BIN=/path/to/dsh" ;;
    kit) DSH=$KIT_DSH ;;
    *) return 0 ;;
  esac
  DSH_HOME=${DSH_HOME:-${S_DSH_HOME:-$KIT/home}}
  DSH_PROFILE=${DSH_PROFILE:-${S_DSH_PROFILE:-web}}
  export DSH_HOME
}

# A Node runtime for the kit's own small scripts: the system node, else Desktop's runtime.
NODE_CMD=()
pick_node() { # [desktop-first]
  if [ "${1:-}" = desktop-first ] && [ -n "$DESKTOP_APP" ]; then NODE_CMD=(env ELECTRON_RUN_AS_NODE=1 "$(desktop_exe)"); return 0; fi
  if command -v node >/dev/null 2>&1; then NODE_CMD=(node); return 0; fi
  if [ -n "$DESKTOP_APP" ]; then NODE_CMD=(env ELECTRON_RUN_AS_NODE=1 "$(desktop_exe)"); return 0; fi
  return 1
}
run_node() { "${NODE_CMD[@]}" "$@"; }
node_label() { [ "${NODE_CMD[0]}" = node ] && echo "node $(node -v)" || echo "Desktop's runtime (node $(run_node -p process.versions.node))"; }

need_node_pnpm() {
  command -v node >/dev/null || die "Node.js not found; install Node 24 LTS (DSH needs ^22.19 or >=24)"
  node -e 'const [a,b]=process.versions.node.split(".").map(Number); if(!(a>=24||(a===22&&b>=19))){console.error("kit: Node "+process.versions.node+" is too old; DSH needs ^22.19 or >=24");process.exit(1)}'
  command -v pnpm >/dev/null || die "pnpm not found; DSH installs plugins with pnpm: corepack enable && corepack prepare pnpm@11.28.5 --activate (or npm i -g pnpm@11)"
}

# This machine's IPv4 addresses as "<ip> <interface>" (interface "?" when unknown), loopback left out.
lan_addrs() {
  if command -v ip >/dev/null 2>&1; then ip -4 -o addr show scope global | awk '{sub(/\/.*/, "", $4); print $4, $2}'
  elif command -v ifconfig >/dev/null 2>&1; then
    ifconfig | awk '/^[^ \t]/{i=$1; sub(/:$/, "", i)} /inet /{a=$2; sub(/^addr:/, "", a); if (a != "127.0.0.1") print a, i}'
  elif command -v hostname >/dev/null 2>&1; then hostname -I 2>/dev/null | tr ' ' '\n' | grep -v '^$' | sed 's/$/ ?/' || true
  fi
}
lan_ips() { lan_addrs | awk '{print $1}'; }

# What other machines can do with an address.
ip_kind() { # <ip> [<interface>]
  case ${2:-} in
    docker* | br-* | veth* | bridge* | virbr* | vmnet* | cni* | podman*) echo 'virtual bridge (Docker, VMs): not reachable from other machines'; return ;;
  esac
  case $1 in
    198.1[89].*) echo 'proxy/VPN tunnel (198.18.0.0/15): not reachable from other machines' ;;
    100.6[4-9].* | 100.[7-9][0-9].* | 100.1[01][0-9].* | 100.12[0-7].*) echo 'Tailscale (100.64.0.0/10): reachable from machines in the same tailnet' ;;
    169.254.*) echo 'link-local: not usable' ;;
    10.* | 172.1[6-9].* | 172.2[0-9].* | 172.3[01].* | 192.168.*) echo 'private network (LAN / cloud VPC)' ;;
    *) case ${2:-} in tailscale*) echo 'Tailscale' ;; *) echo 'public or other' ;; esac ;;
  esac
}

# The address list doctor, relay and collect print.
list_addrs() { # [prefix]
  lan_addrs | while read -r ip ifname; do echo "${1:-  }$ip  ($ifname; $(ip_kind "$ip" "$ifname"))"; done
}

http_ok() { # <url>: 0 when it answers 200
  if command -v curl >/dev/null 2>&1; then curl -fsS -m 3 -o /dev/null "$1" 2>/dev/null
  elif pick_node; then run_node -e 'fetch(process.argv[1],{signal:AbortSignal.timeout(3000)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))' "$1"
  else return 1
  fi
}

http_up() { # <url>: 0 when anything answers (DSH answers 401 without its token)
  if command -v curl >/dev/null 2>&1; then [ "$(curl -s -m 3 -o /dev/null -w '%{http_code}' "$1" 2>/dev/null)" != 000 ]
  elif pick_node; then run_node -e 'fetch(process.argv[1],{signal:AbortSignal.timeout(3000)}).then(()=>process.exit(0),()=>process.exit(1))' "$1"
  else return 1
  fi
}

relay_url() { echo "ws://$1:$2/aio-relay/v1"; }
health_url() { echo "http://$1:$2/aio-relay/v1/health"; }

# --- the plugin ----------------------------------------------------------------------------------
profile_dir() { [ "$ENV" = desktop ] && desktop_profile || echo "$DSH_HOME/profiles/$DSH_PROFILE"; }
plugin_installed() { [ -f "$(profile_dir)/package.json" ] && grep -q "\"@$SCOPE/dsh-aio-bundle\"" "$(profile_dir)/package.json"; }
# Installed from this folder, this build of the packages: nothing to do.
plugin_current() {
  plugin_installed && grep -q "file:$BUNDLE\"" "$(profile_dir)/package.json" && [ -f "$BUNDLE" ] \
    && [ "$(cat "$KIT/local/stamp" 2>/dev/null)" = "$(pkg_stamp)" ]
}

# The bundle names its three packages by version (as published). Nothing is on npm yet, so point them
# at the tarballs in packages/ by absolute file: path (this machine's path), and repack with tar.
make_bundle() {
  local stage="$KIT/local/stage" src="$PKG/$SCOPE-dsh-aio-bundle-$VERSION.tgz"
  [ -f "$src" ] || die "missing $src"
  rm -rf "$KIT/local" && mkdir -p "$stage"
  tar xzf "$src" -C "$stage"
  run_node - "$stage/package/package.json" "$PKG" "$SCOPE" "$VERSION" <<'JS'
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
  (cd "$stage" && COPYFILE_DISABLE=1 tar czf "$BUNDLE" package)
  rm -rf "$stage"
  pkg_stamp > "$KIT/local/stamp"
}

install_dsh() { # kit environment: DSH into runtime/
  [ -x "$KIT_DSH" ] && return 0
  echo "› installing @deepseek-ai/dsh@$DSH_VERSION into $KIT/runtime"
  # pnpm, with the install scripts of DSH's native dependencies allowed (terminal, FFI, subprocess helper).
  mkdir -p "$KIT/runtime"
  echo '{ "name": "aio-trial-runtime", "private": true }' > "$KIT/runtime/package.json"
  printf '%s\n' 'packages: []' 'allowBuilds:' "  '@deepseek-ai/dsh-subprocess-local': true" '  koffi: true' '  node-pty: true' '  protobufjs: true' \
    > "$KIT/runtime/pnpm-workspace.yaml"
  (cd "$KIT/runtime" && pnpm add -w "@deepseek-ai/dsh@$DSH_VERSION")
  find_kit_dsh || die "pnpm installed @deepseek-ai/dsh into $KIT/runtime, but there is no dsh to run (no node_modules/.bin/dsh, no package bin)"
}

install_plugin() {
  case $ENV in
    desktop)
      desktop_check
      pick_node desktop-first ;;
    cli | kit)
      need_node_pnpm
      pick_node
      if [ "$ENV" = kit ]; then install_dsh; fi
      [ -x "$DSH" ] || die "dsh '$DSH' is not executable"
      local v
      v=$("$DSH" --version 2>/dev/null | tr -d 'v ' || true)
      echo "› dsh $v at $DSH; home $DSH_HOME, profile $DSH_PROFILE"
      version_ok "$v" || note "dsh $v is outside what the plugin accepts (>=0.2.1-rc.5 <0.3.0); it may refuse to load"
      [ "$DSH_PROFILE" = web ] || note "profile '$DSH_PROFILE': the plugin's page and \"open here\" need a web profile" ;;
  esac
  if plugin_current; then echo "› the plugin $VERSION is already installed in $(profile_dir)"; return 0; fi
  # Another build with the same version (a newer kit over this folder): remove it first, so the package
  # manager does not keep the old files. Pairings and the relay key are in the home, not in the plugin.
  if plugin_installed; then
    echo "› replacing the installed plugin with this kit's build"
    plugin_cli remove "@$SCOPE/dsh-aio-bundle"
  fi
  make_bundle
  echo "› installing the plugin into $(profile_dir)"
  [ "$ENV" = desktop ] || mkdir -p "$DSH_HOME"
  plugin_cli add "$BUNDLE"
}

plugin_cli() { # add|remove <what>
  if [ "$ENV" = desktop ]; then DSH_HOME="$DESKTOP_HOME" "$(desktop_cli)" plugin --profile desktop "$@"
  else "$DSH" plugin --profile "$DSH_PROFILE" "$@"; fi
}

# --- settings ------------------------------------------------------------------------------------
# relayServer: server runs the built-in relay on its LAN IP; slaver leaves it off and uses the relay
# at <relay-ip> as its external relay (address and access key are entered on the page: the key comes
# from the relay).
write_settings() {
  local enabled=false host=127.0.0.1
  [ "$MODE" = server ] && { enabled=true; host=$IP; }
  if [ "$ENV" = desktop ]; then
    desktop_patch set "$NAME" "$enabled" "$host"
    echo "› Desktop settings in $(desktop_profile)/cordis.patch.yml (- id: aio)"
  else
    {
      # The kit's own home gets its workspace folder inside the kit; an existing home keeps its own.
      [ "$DSH_HOME" != "$KIT/home" ] || printf '%s\n' '- id: workspace-controller' '  config:' "    documentsDirectory: '$DSH_HOME/documents'"
      cat <<EOF
- id: aio
  config:
    machineName: '$NAME'
    allowInsecureTransport: true
    relayServer:
      enabled: $enabled
      host: '$host'
      port: $RELAY_PORT
      tlsCertFile: ''
      tlsKeyFile: ''
      publicUrl: ''
EOF
    } > "$KIT/trial.patch.yml"
    echo "› settings in $KIT/trial.patch.yml (used by ./kit.sh start)"
  fi
}

# Desktop has no --patch and no settings form for this plugin, so the trial settings go into the
# profile's own patch layer, cordis.patch.yml (an earlier aio entry is replaced; the rest of the file,
# which Desktop also writes, is kept). The first change keeps a copy in desktop-backup/.
desktop_patch() { # set <name> <enabled> <host> | remove
  local file
  file="$(desktop_profile)/cordis.patch.yml"
  [ -f "$KIT/desktop-backup/cordis.patch.yml" ] || [ ! -f "$file" ] || { mkdir -p "$KIT/desktop-backup" && cp "$file" "$KIT/desktop-backup/cordis.patch.yml"; }
  ELECTRON_RUN_AS_NODE=1 "$(desktop_exe)" - "$file" "$1" "${2:-}" "${3:-false}" "${4:-127.0.0.1}" "$RELAY_PORT" <<'JS'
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
  kept.push('# aio-trial-kit: All-in-one trial settings (./kit.sh config changes them, ./kit.sh uninstall removes them)',
    '- id: aio', '  config:', `    machineName: ${JSON.stringify(name)}`, '    allowInsecureTransport: true', '    relayServer:',
    `      enabled: ${enabled}`, `      host: ${JSON.stringify(host)}`, `      port: ${Number(port)}`,
    "      tlsCertFile: ''", "      tlsKeyFile: ''", "      publicUrl: ''")
}
fs.writeFileSync(file, kept.join('\n') + '\n')
JS
}

check_ip() { # <mode> <ip>
  case $2 in
    127.* | localhost | ::1) note "$2 is this machine's loopback address: other machines cannot reach it (fine only when everything runs on this one machine)" ;;
    *) if [ "$1" = server ] && ! lan_ips | grep -qx "$2"; then note "$2 is not one of this machine's addresses ($(lan_ips | tr '\n' ' '))"; fi
       case $(ip_kind "$2" "$(lan_addrs | awk -v ip="$2" '$1==ip{print $2}')") in
         virtual* | proxy* | link-local*) note "$2 is a $(ip_kind "$2" "$(lan_addrs | awk -v ip="$2" '$1==ip{print $2}')")" ;;
         Tailscale*) [ "$1" = server ] || [ "$1" = relay ] || note "$2 is a Tailscale address: this machine must be in the same tailnet (tailscale status)" ;;
       esac ;;
  esac
}

next_steps() {
  local url
  [ -n "$IP" ] || { echo "  On the 多机合一 page → 外部中继: the relay's address and access key → 使用这个中继."; return 0; }
  if [ "$MODE" = server ]; then
    url=$(relay_url "$IP" "$RELAY_PORT")
    echo "  On the 多机合一 page: \"内置中继：正在监听 $url\"; 显示访问密钥 gives the key the other machines need."
  else
    url=$(relay_url "$IP" "$RELAY_PORT")
    echo "  On the 多机合一 page → 外部中继: address $url, and the relay's access key → 使用这个中继."
    http_ok "$(health_url "$IP" "$RELAY_PORT")" || note "the relay at $IP:$RELAY_PORT does not answer yet (start it first; check the IP and the firewall)"
  fi
}

# server|slaver <name> <ip>: install where needed, write the settings, start.
setup() {
  MODE=$1 NAME=$2 IP=$3
  [ -n "$NAME" ] && { [ -n "$IP" ] || [ "${ALIAS:-}" = yes ]; } || die "usage: ./kit.sh $MODE <name> <$([ "$MODE" = server ] && echo lan-ip || echo relay-ip)> [--port N]"
  detect_env
  [ -z "$S_ENV" ] || [ "$S_ENV" = "$ENV" ] || note "this folder was set up for '$S_ENV' before; that install stays until './kit.sh uninstall --env $S_ENV'"
  resolve_cli
  echo "› $MODE '$NAME' on $ENV ($ENV_WHY)"
  [ -z "$IP" ] || check_ip "$MODE" "$IP"
  install_plugin
  write_settings
  save_state
  [ -z "$IP" ] || echo "› $MODE '$NAME': relay $(relay_url "$IP" "$RELAY_PORT")$([ "$MODE" = server ] && echo ' (built-in, on this machine)' || echo ' (elsewhere)')"
  if [ "$ENV" = desktop ]; then
    echo "done. Keep this folder: Desktop installs the plugin's packages from it by path."
    echo "  Open DeepSeek Harness → 多机合一 (TRIAL.md)."
    next_steps
  elif [ "$NO_START" = yes ]; then
    echo "done. Start DSH with ./kit.sh start"; next_steps
  else
    next_steps; start_dsh
  fi
}

load_saved() { # commands that work on an earlier setup
  [ -n "$S_ENV" ] || die "nothing is set up in this folder yet: ./kit.sh server <name> <lan-ip> or ./kit.sh slaver <name> <relay-ip>"
  [ -z "$OPT_ENV" ] || [ "$OPT_ENV" = "$S_ENV" ] || die "this folder is set up for '$S_ENV', not '$OPT_ENV'"
  detect_env
  resolve_cli
  MODE=$S_MODE NAME=$S_NAME IP=$S_IP
}

start_dsh() {
  [ "$ENV" != desktop ] || { echo "Desktop: open DeepSeek Harness (it reads the settings at start)."; return 0; }
  [ -x "$DSH" ] || die "dsh '$DSH' not found; run ./kit.sh server|slaver first"
  [ -f "$KIT/trial.patch.yml" ] || write_settings
  [ -n "${DEEPSEEK_API_KEY:-}" ] || note "DEEPSEEK_API_KEY is not set; set the model key in DSH's settings, or the agent cannot answer"
  local log="$KIT/logs/dsh-$NAME.log" extra=() authority
  if [ -n "$PUBLIC_URL" ]; then
    authority=${PUBLIC_URL#*://}; authority=${authority%%/*}
    extra=(--public-url "$PUBLIC_URL" --trusted-host "$authority")
  fi
  echo "› DSH '$NAME' ($MODE; profile $DSH_PROFILE, home $DSH_HOME) on http://127.0.0.1:$UI_PORT${PUBLIC_URL:+, opened at $PUBLIC_URL} (log: $log)"
  echo "  open the URL with token= printed below; Ctrl-C stops"
  "$DSH" "$DSH_PROFILE" --patch "$KIT/trial.patch.yml" --host 127.0.0.1 --port "$UI_PORT" --no-open ${extra[@]+"${extra[@]}"} 2>&1 | tee -a "$log"
}

config_cmd() {
  load_saved
  [ "$S_MODE" = server ] || [ "$S_MODE" = slaver ] || die "config changes a server or slaver; this folder has mode '$S_MODE'"
  NAME=${OPT_NAME:-$(arg 0)}; NAME=${NAME:-$S_NAME}
  IP=${OPT_IP:-$(arg 1)}; IP=${IP:-$S_IP}
  [ "$ENV" != desktop ] || desktop_check quiet
  check_ip "$MODE" "$IP"
  write_settings
  save_state
  echo "› $MODE '$NAME', relay $(relay_url "$IP" "$RELAY_PORT"). Restart DSH to use it ($([ "$ENV" = desktop ] && echo 'open DeepSeek Harness' || echo 'Ctrl-C, then ./kit.sh start'))."
}

# --- relay ---------------------------------------------------------------------------------------
# The standalone relay and its one dependency (ws) are tarballs in packages/; unpacking them is the
# whole install, so it needs no npm and no network. Desktop's runtime runs it when the app is there.
relay_cmd() {
  local host=${OPT_HOST:-$(arg 0)} run="$KIT/relay-run" key="$KIT/relay.key" ws
  host=${host:-0.0.0.0}
  case $OPT_ENV in desktop) [ -n "$DESKTOP_APP" ] || die "Desktop not found"; pick_node desktop-first ;; cli | kit) pick_node || true; [ "${NODE_CMD[0]:-}" = node ] || die "node not found" ;; *) pick_node desktop-first || die "no Node runtime: install Node (>=20) or DeepSeek Harness Desktop" ;; esac
  run_node -e 'process.exit(Number(process.versions.node.split(".")[0])>=20?0:1)' || die "the relay needs Node >= 20 ($(node_label))"
  if [ ! -f "$run/node_modules/@$SCOPE/dsh-aio-relay/bin.js" ] || [ "$(cat "$run/version" 2>/dev/null)" != "$VERSION $(pkg_stamp)" ]; then
    ws=$(ls "$PKG"/ws-*.tgz 2>/dev/null | head -1)
    [ -n "$ws" ] || die "missing packages/ws-*.tgz"
    rm -rf "$run/node_modules" && mkdir -p "$run/node_modules/@$SCOPE/dsh-aio-relay" "$run/node_modules/ws"
    tar xzf "$PKG/$SCOPE-dsh-aio-relay-$VERSION.tgz" -C "$run/node_modules/@$SCOPE/dsh-aio-relay" --strip-components 1
    tar xzf "$ws" -C "$run/node_modules/ws" --strip-components 1
    echo "$VERSION $(pkg_stamp)" > "$run/version"
  fi
  [ -f "$key" ] || run_node -e 'const f=process.argv[1];require("node:fs").writeFileSync(f,"aiorelay_"+require("node:crypto").randomBytes(32).toString("base64url")+"\n",{mode:0o600})' "$key"
  printf 'R_HOST=%q\nR_PORT=%q\n' "$host" "$RELAY_PORT" > "$RELAY_STATE"
  echo "› standalone relay on $host:$RELAY_PORT with $(node_label)"
  if [ "$host" = 0.0.0.0 ]; then
    echo "› relay address (use the one the other machines can reach):"
    lan_addrs | while read -r ip ifname; do echo "    $(relay_url "$ip" "$RELAY_PORT")  ($ifname; $(ip_kind "$ip" "$ifname"))"; done
  else
    echo "› relay address: $(relay_url "$host" "$RELAY_PORT")"
    check_ip relay "$host"
  fi
  echo "› access key:    $(cat "$key")"
  local log="$KIT/logs/relay.log"
  local cmd=("${NODE_CMD[@]}" "$run/node_modules/@$SCOPE/dsh-aio-relay/bin.js" --host "$host" --port "$RELAY_PORT" --key-file "$key" --allow-insecure)
  if [ "$BACKGROUND" = yes ]; then
    relay_stop quiet
    nohup "${cmd[@]}" < /dev/null >> "$log" 2>&1 &
    echo $! > "$run/relay.pid"
    sleep 1
    kill -0 "$(cat "$run/relay.pid")" 2>/dev/null || { tail -5 "$log" >&2; die "the relay did not start (log: $log)"; }
    echo "  running in the background (pid $(cat "$run/relay.pid"), log $log); ./kit.sh stop stops it"
  else
    echo "  (log: $log; Ctrl-C stops)"
    "${cmd[@]}" 2>&1 | tee -a "$log"
  fi
}

relay_stop() {
  local pidf="$KIT/relay-run/relay.pid"
  if [ -f "$pidf" ] && kill -0 "$(cat "$pidf")" 2>/dev/null; then
    kill "$(cat "$pidf")"; [ -n "${1:-}" ] || echo "› stopped the relay (pid $(cat "$pidf"))"
  elif [ -z "${1:-}" ]; then echo "no background relay is running"
  fi
  rm -f "$pidf"
}

# --- status, doctor, uninstall, collect ----------------------------------------------------------
describe_env() {
  case $ENV in
    desktop) echo "desktop: DeepSeek Harness Desktop $(desktop_version) at $DESKTOP_APP; home $DESKTOP_HOME (profile desktop)" ;;
    cli) echo "cli: dsh at $DSH; home $DSH_HOME (profile $DSH_PROFILE)" ;;
    kit) echo "kit: dsh $DSH_VERSION in $KIT/runtime ($([ -x "$KIT_DSH" ] && echo installed || echo 'not installed yet')); home $DSH_HOME (profile $DSH_PROFILE)" ;;
  esac
}

saved_relay() {
  if [ -z "$S_IP" ]; then echo "set on the page"; else echo "$(relay_url "$S_IP" "$S_RELAY_PORT")$([ "$S_MODE" = server ] && echo ' built-in, on this machine')"; fi
}

relay_status() {
  [ -n "$R_PORT" ] || { echo "standalone relay: not set up here"; return 0; }
  local h=$R_HOST state
  [ "$h" = 0.0.0.0 ] && h=127.0.0.1
  http_ok "$(health_url "$h" "$R_PORT")" && state=running || state='not running'
  echo "standalone relay: on $R_HOST:$R_PORT, $state$([ -f "$KIT/relay-run/relay.pid" ] && echo " (background pid $(cat "$KIT/relay-run/relay.pid"))")"
}

status_cmd() {
  detect_env; resolve_cli
  echo "environment: $(describe_env)"
  echo "  ($ENV_WHY)"
  if [ -n "$S_MODE" ]; then
    MODE=$S_MODE NAME=$S_NAME IP=$S_IP
    echo "mode: $S_MODE '$S_NAME', relay $(saved_relay)"
    echo "plugin: $(plugin_installed && echo "installed in $(profile_dir)" || echo "not installed in $(profile_dir)")"
    if [ "$ENV" = desktop ]; then
      echo "DSH: Desktop is $(desktop_running && echo running || echo 'not running')"
    else
      echo "DSH: $(http_up "http://127.0.0.1:$S_UI_PORT/" && echo "running on http://127.0.0.1:$S_UI_PORT" || echo "not answering on 127.0.0.1:$S_UI_PORT")"
    fi
    [ -z "$S_IP" ] || echo "relay $S_IP:$S_RELAY_PORT: $(http_ok "$(health_url "$S_IP" "$S_RELAY_PORT")" && echo reachable || echo 'not reachable')"
  else
    echo "mode: no server/slaver set up here"
  fi
  relay_status
}

doctor_cmd() {
  echo "system: $(uname -sm)"
  detect_env; resolve_cli
  echo "environment: $(describe_env)"
  echo "  ($ENV_WHY; override with --env desktop|cli|kit)"
  local modes=''
  [ -n "$S_MODE" ] && modes="$S_MODE '$S_NAME' (relay $(saved_relay))"
  [ -n "$R_PORT" ] && modes="${modes:+$modes + }standalone relay on $R_HOST:$R_PORT"
  echo "mode: ${modes:-not set up yet (relay | server <name> <lan-ip> | slaver <name> <relay-ip>)}"
  local ok=yes
  case $ENV in
    desktop)
      [ -n "$DESKTOP_APP" ] || { echo "  ✗ Desktop not found"; ok=no; }
      if [ -n "$DESKTOP_APP" ]; then
        version_ok "$(desktop_version)" || { echo "  ✗ Desktop $(desktop_version) is outside >=0.2.1-rc.5 <0.3.0"; ok=no; }
        [ -f "$(desktop_profile)/package.json" ] || { echo "  ✗ Desktop's profile is not initialized (open the app once, Cmd+Q)"; ok=no; }
        desktop_running && echo "  • Desktop is running (quit it before server/slaver/config/uninstall)"
      fi ;;
    cli | kit)
      if command -v node >/dev/null; then echo "  ✓ node $(node -v)"; else echo "  ✗ node not found (Node 24 LTS)"; ok=no; fi
      if command -v pnpm >/dev/null; then echo "  ✓ pnpm $(pnpm -v)"; else echo "  ✗ pnpm not found (corepack enable && corepack prepare pnpm@11.28.5 --activate)"; ok=no; fi
      if [ "$ENV" = cli ]; then
        if [ -x "$DSH" ]; then echo "  ✓ dsh $("$DSH" --version 2>&1)"; else echo "  ✗ dsh '$DSH' not executable"; ok=no; fi
      fi ;;
  esac
  if pick_node desktop-first; then echo "  ✓ relay runtime: $(node_label)"; else echo "  ✗ no Node runtime for the relay"; fi
  echo "addresses of this machine (give the other machines one they can reach):"; list_addrs
  [ "$ok" = yes ] && echo "ready." || echo "fix the ✗ items above."
}

uninstall_cmd() {
  relay_stop quiet
  rm -rf "$KIT/relay-run"
  [ -z "$R_PORT" ] || echo "› removed the standalone relay (relay.key stays; delete it for a new key)"
  if [ -z "$S_ENV" ] && [ -z "$OPT_ENV" ]; then echo "done."; return 0; fi
  detect_env; resolve_cli
  if [ "$ENV" = desktop ]; then
    desktop_check
    desktop_patch remove
    echo "› removed the aio entry from $(desktop_profile)/cordis.patch.yml"
  else
    rm -f "$KIT/trial.patch.yml"
  fi
  if plugin_installed; then
    echo "› removing the plugin from $(profile_dir)"
    plugin_cli remove "@$SCOPE/dsh-aio-bundle"
  fi
  rm -rf "$KIT/local"
  [ "$S_ENV" != "$ENV" ] || rm -f "$STATE"
  local home=$DESKTOP_HOME
  [ "$ENV" = desktop ] || home=$DSH_HOME
  echo "done. Pairings and the relay key stay in $home (storages/aio.json, credentials)."
  [ "$ENV" != kit ] || echo "  DSH itself is in $KIT/runtime; delete this folder to remove everything."
  [ "$ENV" != desktop ] || echo "  Reopen DeepSeek Harness."
}

collect_cmd() {
  detect_env; resolve_cli
  local out list="$KIT/logs/files.txt"
  out="$KIT/aio-report-$(hostname -s 2>/dev/null || hostname)-$(date +%Y%m%d-%H%M%S).tar.gz"
  pick_node desktop-first || die "collect needs a Node runtime (to scan for secrets)"
  {
    echo "== $(uname -a)"
    echo "node $(node -v 2>&1 || true)  pnpm $(pnpm -v 2>&1 || true)"
    echo "== environment: $(describe_env)"; echo "   ($ENV_WHY)"
    if [ "$ENV" != desktop ]; then
      if [ -x "$DSH" ]; then echo "dsh $("$DSH" --version 2>&1 || true) at $DSH"
      else
        echo "dsh: '$DSH' is not executable"
        [ "$ENV" != kit ] || { echo "runtime/node_modules/.bin:"; ls "$KIT/runtime/node_modules/.bin" 2>&1 | sed 's/^/  /'; }
      fi
      echo "dsh started by this kit:"; ps -eo pid=,args= 2>/dev/null | grep -F -- "--patch $KIT/trial.patch.yml" | grep -v -e grep -e tee | sed 's/^/  /' || true
    fi
    [ -f "$STATE" ] && { echo "== kit.state"; cat "$STATE"; }
    [ -f "$RELAY_STATE" ] && { echo "== relay.state"; cat "$RELAY_STATE"; }
    [ -f "$KIT/trial.patch.yml" ] && { echo "== trial.patch.yml"; cat "$KIT/trial.patch.yml"; }
    [ "$ENV" = desktop ] && [ -f "$(desktop_profile)/cordis.patch.yml" ] && { echo "== Desktop cordis.patch.yml"; cat "$(desktop_profile)/cordis.patch.yml"; }
    echo "== addresses"; list_addrs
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
  rm -rf "$KIT/logs/home" "$KIT/logs/desktop"
  case $ENV in
    desktop) copy_home "$DESKTOP_HOME" desktop desktop ;;
    *) [ "$DSH_HOME" = "$KIT/home" ] || copy_home "$DSH_HOME" "$DSH_PROFILE" home ;;
  esac
  (cd "$KIT" && {
    find logs -type f ! -name files.txt ! -name 'secret-scan.txt'
    if [ "$ENV" != desktop ] && [ "$DSH_HOME" = "$KIT/home" ]; then
      [ -d "home/profiles/$DSH_PROFILE/.plugin-manager/logs" ] && find "home/profiles/$DSH_PROFILE/.plugin-manager/logs" -type f
      [ -d home/storages ] && find home/storages -maxdepth 1 -name 'aio.json'
      [ -d home/sessions ] && find home/sessions -type f
    fi
    true
  } > "$list")
  # No secrets: .credentials.yaml and relay.key are never included. The files are copied into a staging
  # folder with the DSH web token (the ?token= in the URL DSH prints), pairing codes and tokens, and relay
  # keys replaced; the archive is made from the copies, and the scan checks what goes into it.
  local stage="$KIT/.report"
  rm -rf "$stage" && mkdir -p "$stage"
  (cd "$KIT" && run_node - "$list" "$stage" <<'JS'
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib')
const [list, stage] = process.argv.slice(2)
const rules = [
  ['DSH web token', /([?&]token=)[^&#\s"'<>]+/g, '$1<redacted>'],
  ['pairing code', /\baio1\.[A-Za-z0-9_-]{40,}/g, 'aio1.<redacted>'],
  ['pairing token', /\baio_[A-Za-z0-9_-]{43}\b/g, 'aio_<redacted>'],
  ['relay access key', /\baiorelay_[A-Za-z0-9_-]{43}\b/g, 'aiorelay_<redacted>'],
]
const redacted = [], found = []
for (const file of fs.readFileSync(list, 'utf8').split('\n').filter(Boolean)) {
  let data = fs.readFileSync(file)
  const zstd = file.endsWith('.zstd')
  let text = data.toString('utf8')
  if (zstd) { try { text = zlib.zstdDecompressSync(data).toString('utf8') } catch { text = '' } }
  if (!zstd && !data.includes(0)) {
    for (const [name, pattern, replacement] of rules) {
      const hits = text.match(pattern)?.length ?? 0
      if (hits > 0) { redacted.push(`${file}: ${hits} ${name}${hits > 1 ? 's' : ''}`); text = text.replace(pattern, replacement) }
    }
    data = Buffer.from(text, 'utf8')
  }
  for (const [name, pattern] of rules) {
    if (text.replace(/<redacted>/g, '').match(new RegExp(pattern.source))) found.push(`${file}: ${name}`)
  }
  fs.mkdirSync(path.dirname(path.join(stage, file)), { recursive: true })
  fs.writeFileSync(path.join(stage, file), data)
}
const lines = [found.length === 0
  ? 'secret scan: no DSH web token, pairing code, pairing token or relay key in the report'
  : `secret scan: FOUND (these files are in the report as they are)\n  ${found.join('\n  ')}`]
if (redacted.length > 0) lines.push(`redacted:\n  ${redacted.join('\n  ')}`)
console.log(lines.join('\n'))
JS
  ) | tee "$KIT/logs/secret-scan.txt"
  cp "$KIT/logs/secret-scan.txt" "$stage/logs/secret-scan.txt" 2>/dev/null || { mkdir -p "$stage/logs" && cp "$KIT/logs/secret-scan.txt" "$stage/logs/"; }
  echo "logs/secret-scan.txt" >> "$list"
  (cd "$stage" && tar czf "$out" -T "$list")
  rm -rf "$stage"
  echo "send back: $out"
}

# --- commands ------------------------------------------------------------------------------------
case $CMD in
  relay) relay_cmd ;;
  server | slaver) setup "$CMD" "${OPT_NAME:-$(arg 0)}" "${OPT_IP:-$(arg 1)}" ;;
  start)
    if [ -n "$(arg 0)" ]; then # old form: start <name> [<relay-ip>]
      ALIAS=yes
      if [ -n "$(arg 1)" ]; then setup server "$(arg 0)" "$(arg 1)"; else setup slaver "$(arg 0)" "$([ "$S_MODE" = slaver ] && echo "$S_IP")"; fi
    else load_saved; start_dsh; fi ;;
  status) status_cmd ;;
  config) config_cmd ;;
  stop) relay_stop ;;
  uninstall) uninstall_cmd ;;
  doctor) doctor_cmd ;;
  collect) collect_cmd ;;
  # Old names, kept as aliases.
  install) detect_env; resolve_cli; install_plugin; MODE=${S_MODE:-} NAME=${S_NAME:-} IP=${S_IP:-}; save_state; echo "done. Next: ./kit.sh server|slaver ..." ;;
  install-desktop | desktop-config)
    OPT_ENV=desktop NO_START=yes ALIAS=yes
    [ -n "$(arg 0)" ] || die "usage: ./kit.sh $CMD <name> [<relay-ip>]"
    if [ -n "$(arg 1)" ]; then setup server "$(arg 0)" "$(arg 1)"; else setup slaver "$(arg 0)" "$([ "$S_MODE" = slaver ] && echo "$S_IP")"; fi ;;
  uninstall-desktop) OPT_ENV=desktop; uninstall_cmd ;;
  help | *) sed -n '2,25p' "$0"; [ "$CMD" = help ] || exit 2 ;;
esac
