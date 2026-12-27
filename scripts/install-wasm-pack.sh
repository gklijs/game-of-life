#!/usr/bin/env sh
# Installs a prebuilt wasm-pack for Linux x86-64 into $1 (default ~/.local/bin),
# unless wasm-pack is already on the PATH. Used by the Netlify and CI builds.
# Locally, install it once with `cargo install wasm-pack` instead.
set -eu

VERSION=0.15.2
DIR="${1:-$HOME/.local/bin}"

if command -v wasm-pack >/dev/null 2>&1; then
  echo "Using $(wasm-pack --version)"
  exit 0
fi

NAME="wasm-pack-v$VERSION-x86_64-unknown-linux-musl"
mkdir -p "$DIR"
curl -sSfL "https://github.com/wasm-bindgen/wasm-pack/releases/download/v$VERSION/$NAME.tar.gz" |
  tar -xz -C "$DIR" --strip-components=1 "$NAME/wasm-pack"
echo "Installed $("$DIR/wasm-pack" --version) in $DIR"
