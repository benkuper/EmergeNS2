#!/usr/bin/env bash
set -euo pipefail

fail() {
  printf '[launch] %s\n' "$*" >&2
  exit 1
}

if [[ ${1:-} == --help || ${1:-} == -h ]]; then
  printf '%s\n' 'Usage: ./launch-linux.sh [--server] [--open] [--watch] [Vite options]' \
    'Builds and starts the EmergeNS2 browser workbench. Open the URL printed by Vite.' \
    'Use --server to also start the local Lab.'
  exit 0
fi

[[ $(uname -s) == Linux ]] || fail 'This launcher is for Linux.'
arch=$(uname -m)
case "$arch" in
  x86_64)
    node_arch=x64
    node_sha=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937
    bindgen_host=x86_64-unknown-linux-musl
    zig_sha=02aa270f183da276e5b5920b1dac44a63f1a49e55050ebde3aecc9eb82f93239
    ;;
  aarch64)
    node_arch=arm64
    node_sha=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8
    bindgen_host=aarch64-unknown-linux-gnu
    zig_sha=958ed7d1e00d0ea76590d27666efbf7a932281b3d7ba0c6b01b0ff26498f667f
    ;;
  *) fail "Unsupported Linux architecture $arch. Use x86-64 or ARM64." ;;
esac

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
tools="$PWD/.tools/linux-launch"
mkdir -p "$tools"
exec 9>"$tools/setup.lock"
flock 9
stage=$(mktemp -d "$tools/setup.XXXXXXXX")
cleanup() { rm -rf -- "$stage"; }
trap cleanup EXIT

download() {
  if command -v curl >/dev/null; then
    curl --proto '=https' --proto-redir '=https' --fail --silent --show-error --location \
      --retry 3 --connect-timeout 15 --output "$2" "$1"
  elif command -v wget >/dev/null; then
    wget --https-only --tries=4 --timeout=30 --output-document="$2" "$1"
  else
    fail 'A network downloader (curl or wget) is required on the base Linux system.'
  fi
}

fetch_verified() {
  local url=$1 file=$2 checksum=${3:-}
  if [[ -z $checksum ]]; then
    download "${url}${4}" "$stage/checksum"
    read -r checksum _ < "$stage/checksum"
  fi
  download "$url" "$file"
  printf '%s  %s\n' "$checksum" "$file" | sha256sum --check --status \
    || fail "Checksum verification failed for $url."
}

install_archive() {
  local url=$1 destination=$2 checksum=$3 suffix=${4:-}
  printf '[launch] Downloading %s\n' "${url##*/}"
  fetch_verified "$url" "$stage/archive" "$checksum" "$suffix"
  mkdir "$stage/unpacked"
  tar -xf "$stage/archive" --strip-components=1 -C "$stage/unpacked"
  mv -T -- "$stage/unpacked" "$destination"
}

node_version=v24.24.0
node_name="node-$node_version-linux-$node_arch"
if [[ ! -x "$tools/$node_name/bin/node" ]]; then
  install_archive "https://nodejs.org/dist/$node_version/$node_name.tar.gz" "$tools/$node_name" "$node_sha"
fi

# Rust links host-side build scripts and proc macros even for a Wasm build.
if ! printf 'int main(void) { return 0; }\n' | cc -x c - -o "$stage/link-test" 2>/dev/null; then
  zig_version=0.15.2
  zig_name="zig-$arch-linux-$zig_version"
  if [[ ! -x "$tools/$zig_name/zig" ]]; then
    install_archive "https://ziglang.org/download/$zig_version/$zig_name.tar.xz" "$tools/$zig_name" "$zig_sha"
  fi
  export ZIG_GLOBAL_CACHE_DIR="$tools/zig-cache"
  mkdir -p "$tools/zig-bin"
  export PATH="$tools/zig-bin:$tools/$zig_name:$PATH"
  cat > "$stage/cc" <<'EOF'
#!/usr/bin/env bash
exec zig "${0##*/}" "$@"
EOF
  chmod +x "$stage/cc"
  mv -f -- "$stage/cc" "$tools/zig-bin/cc"
  ln -sf cc "$tools/zig-bin/ar"
fi

export CARGO_HOME="$tools/cargo"
export RUSTUP_HOME="$tools/rustup"
export RUSTUP_TOOLCHAIN=1.95.0
export COREPACK_HOME="$tools/corepack"
export PATH="$tools/$node_name/bin:$CARGO_HOME/bin:$PATH"

if [[ ! -x "$CARGO_HOME/bin/rustup" ]]; then
  printf '%s\n' '[launch] Installing Rust'
  rustup_url="https://static.rust-lang.org/rustup/dist/$arch-unknown-linux-gnu/rustup-init"
  fetch_verified "$rustup_url" "$stage/rustup-init" '' .sha256
  chmod +x "$stage/rustup-init"
  RUSTUP_INIT_SKIP_PATH_CHECK=yes "$stage/rustup-init" -y --no-modify-path \
    --profile minimal --default-toolchain "$RUSTUP_TOOLCHAIN" --target wasm32-unknown-unknown
fi
if ! rustup target list --installed 2>/dev/null | grep -Fx wasm32-unknown-unknown >/dev/null; then
  rustup toolchain install "$RUSTUP_TOOLCHAIN" --profile minimal --target wasm32-unknown-unknown --no-self-update
fi

bindgen_version=$(sed -nE 's/^wasm-bindgen[[:space:]]*=[[:space:]]*"=([0-9.]+)"$/\1/p' crates/web-bindings/Cargo.toml)
[[ -n $bindgen_version ]] || fail 'Could not read the pinned wasm-bindgen version.'
bindgen="wasm-bindgen-$bindgen_version-$bindgen_host"
if [[ ! -x "$tools/$bindgen/wasm-bindgen" ]]; then
  install_archive "https://github.com/wasm-bindgen/wasm-bindgen/releases/download/$bindgen_version/$bindgen.tar.gz" \
    "$tools/$bindgen" '' .sha256sum
fi
export PATH="$tools/$bindgen:$PATH"
corepack pnpm install --frozen-lockfile

cleanup
trap - EXIT
exec 9>&-
export EMERGENS_LINUX_LAUNCH=1
exec corepack pnpm dev:serve "$@"
