#!/usr/bin/env bash
# Pack the two-machine trial kit (dev only, nothing is published):
#   bin/dshw build && plugins/aio/scripts/pack-trial-kit.sh
# Output: plugins/aio/dist/trial-kit/ (published-form tarballs of the four plugin packages and the
# standalone relay, kit.sh, TRIAL.md, SHA256SUMS) and plugins/aio/dist/aio-trial-kit-<VERSION>.tar.gz.
# Afterwards dist/dsh-<DSH_VERSION>/ holds the --local packs again, as instances.sh expects.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
ws=$(cd "$here/../.." && pwd)
WS=$ws
# shellcheck source=/dev/null
source "$ws/workspace.env"
# shellcheck source=/dev/null
source "$here/plugin.env"
dist="$here/dist/dsh-$DSH_VERSION"
kit="$here/dist/trial-kit"
scope=${PKG_SCOPE#@}

"$ws/bin/dshw" pack "$NAME" >/dev/null
"$here/scripts/pack-relay.sh" >/dev/null
rm -rf "$kit" && mkdir -p "$kit/packages"
cp "$dist"/*.tgz "$kit/packages/"
if tar xzOf "$kit/packages/$scope-dsh-aio-bundle-$VERSION.tgz" package/package.json | grep -q '"file:'; then
  echo "pack-trial-kit: the bundle still points at local files" >&2; exit 1
fi
sed -e "s/__DSH_VERSION__/$DSH_VERSION/g" -e "s/__SCOPE__/$scope/g" -e "s/__VERSION__/$VERSION/g" \
  "$here/scripts/trial-kit/kit.sh" > "$kit/kit.sh"
chmod +x "$kit/kit.sh"
cp "$here/TRIAL.md" "$kit/TRIAL.md"
(cd "$kit/packages" && shasum -a 256 ./*.tgz > ../SHA256SUMS)
archive="$here/dist/aio-trial-kit-$VERSION.tar.gz"
COPYFILE_DISABLE=1 tar czf "$archive" -C "$here/dist" trial-kit

"$ws/bin/dshw" pack "$NAME" --local >/dev/null
"$here/scripts/pack-relay.sh" >/dev/null
ls -l "$archive"
