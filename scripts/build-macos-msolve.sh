#!/usr/bin/env bash
set -euo pipefail

install_dir=${1:?Provide an absolute installation directory}
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

export HOMEBREW_NO_AUTO_UPDATE=1
brew install autoconf automake libtool flint gmp mpfr dylibbundler
cd "$work"
curl --fail --location --retry 3 -o msolve.tar.gz \
  https://github.com/algebraic-solving/msolve/archive/refs/tags/v0.12.0.tar.gz
echo '59d2b3d6e9cc44e37c0fd2d9c545a2a56b0938fa0e59efade70c0584d3c6b7ba  msolve.tar.gz' | shasum -a 256 -c
tar -xzf msolve.tar.gz
cd msolve-0.12.0
./autogen.sh
# The Lab uses msolve's default of one worker thread.
CPPFLAGS="-I$(brew --prefix)/include" LDFLAGS="-L$(brew --prefix)/lib" \
  ./configure --disable-openmp --prefix="$install_dir"
make -j"$(sysctl -n hw.logicalcpu)"
make install
