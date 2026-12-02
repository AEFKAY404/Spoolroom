#!/usr/bin/env bash
# Builds the engine's corresponding-source archive from scratch inside a pinned Ubuntu 24.04
# container, so it works the same on macOS, Windows (WSL) and Linux and produces the same
# bytes everywhere (git 2.43, gzip 1.12 and GNU tar 1.35, as used for the published archive).
#
#   scripts/slicer/corresponding-source-docker.sh [out-dir]      (needs Docker)
#
# Writes <out-dir>/orcawasm-wasm-v2.4.2-patch29.tar and .tar.sha256 (default: dist/corresponding-source).
# Optional: HTTPS_PROXY / EXTRA_CA_BUNDLE are passed through for networks that need them.
set -euo pipefail
cd "$(dirname "$0")/../.."
IMAGE="ubuntu:24.04@sha256:261d8cb462e9e7dba34577fd5e443220b1d9cc650157958bbab4523a5c5124e2"
OUT="$(mkdir -p "${1:-dist/corresponding-source}" && cd "${1:-dist/corresponding-source}" && pwd)"
ARGS=(--rm -v "$PWD:/src:ro" -v "$OUT:/out" -e DEBIAN_FRONTEND=noninteractive)
# Only for networks behind an HTTPS-only proxy with its own CA (not needed on a normal connection).
if [ -n "${HTTPS_PROXY:-}" ]; then ARGS+=(--network host -e "HTTPS_PROXY=$HTTPS_PROXY" -e "https_proxy=$HTTPS_PROXY"); fi
if [ -n "${EXTRA_CA_BUNDLE:-}" ]; then ARGS+=(-v "$EXTRA_CA_BUNDLE:/extra-ca.crt:ro" -e GIT_SSL_CAINFO=/extra-ca.crt -e CURL_CA_BUNDLE=/extra-ca.crt -e EXTRA_CA=1); fi
docker run "${ARGS[@]}" "$IMAGE" bash -euo pipefail -c '
  if [ -n "${EXTRA_CA:-}" ]; then
    sed -i "s|http://|https://|g" /etc/apt/sources.list.d/ubuntu.sources
    printf "Acquire::https::CAInfo \"/extra-ca.crt\";\nAcquire::https::Proxy \"%s\";\n" "$HTTPS_PROXY" > /etc/apt/apt.conf.d/90proxy
  fi
  apt-get update -qq >/dev/null
  apt-get install -y -qq --no-install-recommends git curl xz-utils gnupg ca-certificates >/dev/null
  echo "tools: $(git --version) · $(gzip --version | head -1) · $(tar --version | head -1)"
  rm -rf /out/orcawasm-wasm-v2.4.2-patch29
  bash /src/scripts/slicer/corresponding-source.sh /out/orcawasm-wasm-v2.4.2-patch29
'
