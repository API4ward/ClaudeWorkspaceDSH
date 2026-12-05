#!/usr/bin/env bash
# Pack the standalone relay (dev only, not shipped): bin/dshw packs the four plugin packages; the relay is a
# plain Node package that the host package bundles inline, so it is packed here from the build in ./DSH.
#   bin/dshw build && plugins/aio/scripts/pack-relay.sh
# Output: plugins/aio/dist/dsh-<DSH_VERSION>/<scope>-dsh-aio-relay-<VERSION>.tgz
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
ws=$(cd "$here/../.." && pwd)
WS=$ws
# shellcheck source=/dev/null
source "$ws/workspace.env"
# shellcheck source=/dev/null
source "$here/plugin.env"
src="$ws/DSH/packages/$GROUP/aio-relay"
[ -f "$src/lib/index.js" ] && [ -f "$src/lib/bin.js" ] || { echo "pack-relay: $src/lib is missing; run bin/dshw build first" >&2; exit 1; }
out="$here/dist/dsh-$DSH_VERSION"
stage="$out/stage-relay"
rm -rf "$stage" && mkdir -p "$stage"
cp -R "$src/lib" "$src/src" "$src/bin.js" "$src/package.json" "$stage/"
[ -f "$here/packages/aio-relay/README.md" ] && cp "$here/packages/aio-relay/README.md" "$stage/"
cp "$ws/LICENSE" "$stage/" 2>/dev/null || true
python3 - "$stage/package.json" "$PKG_SCOPE" "$VERSION" "$PKG_LICENSE" "$PKG_AUTHOR" "$PKG_REPO" <<'PY'
import json, sys
path, scope, version, license_, author, repo = sys.argv[1:]
pkg = json.load(open(path))
pkg['name'] = f'{scope}/dsh-aio-relay'
pkg['version'] = version
for key in ('devDependencies', 'scripts', 'repository', 'homepage', 'bugs'):
    pkg.pop(key, None)
pkg['files'] = ['lib', 'bin.js', 'src', 'README.md', 'LICENSE']
if license_: pkg['license'] = license_
if author: pkg['author'] = author
if repo: pkg['repository'] = {'type': 'git', 'url': repo}
json.dump(pkg, open(path, 'w'), indent=2)
open(path, 'a').write('\n')
PY
chmod +x "$stage/bin.js"
(cd "$out" && npm_config_cache="$ws/.dshw/tmp/npm-cache" npm pack "$stage" --silent >/dev/null)
rm -rf "$stage"
ls "$out"/*aio-relay*.tgz
