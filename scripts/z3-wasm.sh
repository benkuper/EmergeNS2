#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

version=4.15.8
commit=f80414f4bbd6e367f759655469fb384751fa2d20
cache=${Z3_BUILD_CACHE:-"$PWD/target/z3-build"}
source_dir="$cache/z3-$version"
build_dir="$cache/build-$version"
output="$PWD/target/z3-wasm"

mkdir -p "$cache" "$output"
if [[ ! -d "$source_dir/.git" ]]; then
  git clone --depth 1 --branch "z3-$version" https://github.com/Z3Prover/z3.git "$source_dir"
fi
test "$(git -C "$source_dir" rev-parse HEAD)" = "$commit"

emcmake cmake -S "$source_dir" -B "$build_dir" -G Ninja \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_CXX_FLAGS=-fexceptions \
  -DZ3_SINGLE_THREADED=ON -DZ3_POLLING_TIMER=ON -DZ3_USE_LIB_GMP=OFF \
  -DZ3_BUILD_LIBZ3_SHARED=OFF -DZ3_BUILD_EXECUTABLE=OFF \
  -DZ3_BUILD_TEST_EXECUTABLES=OFF
cmake --build "$build_dir" --target libz3 --parallel "${Z3_BUILD_JOBS:-4}"

# Only the solver worker creates contexts and evaluates generated SMT-LIB.
em++ "$build_dir/libz3.a" --no-entry -O2 -fexceptions \
  -sENVIRONMENT=worker -sMODULARIZE=1 -sFILESYSTEM=0 \
  -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=268435456 \
  '-sEXPORTED_FUNCTIONS=_Z3_mk_config,_Z3_del_config,_Z3_mk_context,_Z3_del_context,_Z3_eval_smtlib2_string' \
  -sEXPORTED_RUNTIME_METHODS=ccall -o "$output/z3.mjs"

cp "$source_dir/LICENSE.txt" "$output/Z3-LICENSE.txt"
cp "$(dirname "$(command -v emcc)")/LICENSE" "$output/Emscripten-LICENSE.txt"
printf '%s\n' "$version" > "$output/version.txt"
