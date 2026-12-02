#!/usr/bin/env bash
# Issue #311: install the Node.js of the firmware build (the bundle of the web UI) into an image
# that has no Node.js: the ESP-IDF image of the CI jobs (firmware, analyzer, e2e-build, CodeQL,
# release.yml) and the E2E image (Dockerfile in this folder: the Docker build context is this
# folder, thus the script is here). One pinned version and its SHA-256 from
# https://nodejs.org/dist/v<version>/SHASUMS256.txt, for x86_64 and aarch64. The tarball goes to
# /opt/node, and node, npm and npx get links in /usr/local/bin. Run it as root:
#
#   idf/tools/e2e/install_node.sh
set -euo pipefail
VERSION=22.23.5
case "$(uname -m)" in
    x86_64)  arch=x64;   sha=cdeb8670a0c81f51b4dc4ac61919f9b1ad917b304bf8221eb939570663d240f8 ;;
    aarch64) arch=arm64; sha=2babb9eb5264860d540849f4b064a6fbdebcdc323657d9d382ce23d313fd5e09 ;;
    *) echo "install_node.sh: no pinned Node.js for $(uname -m)" >&2; exit 1 ;;
esac
if [ "$(node --version 2>/dev/null)" = "v$VERSION" ]; then
    echo "node: v$VERSION is already installed"
    exit 0
fi
name="node-v$VERSION-linux-$arch.tar.xz"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -fsSL --retry 3 --retry-delay 5 --max-time 300 -o "$tmp/$name" "https://nodejs.org/dist/v$VERSION/$name"
echo "$sha  $tmp/$name" | sha256sum -c --quiet -
rm -rf /opt/node
mkdir -p /opt/node
tar -xJf "$tmp/$name" -C /opt/node --strip-components=1 --no-same-owner
for t in node npm npx; do ln -sf "/opt/node/bin/$t" "/usr/local/bin/$t"; done
echo "node: $(node --version), npm $(npm --version)"
