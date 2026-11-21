#!/usr/bin/env bash
# Mirrors .github/workflows/ci.yml's `contract` job on a clean ubuntu:22.04 image.
set -euxo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends ca-certificates curl git make python3 clang-14 llvm-14 lld-14 build-essential >/dev/null
clang-14 --version | head -1
curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain 1.98.1 --target riscv64imac-unknown-none-elf
source "$HOME/.cargo/env"
rustc -vV
rustup component list --installed
cd /src
mkdir -p build/release && CLANG=clang-14 BUILD_DIR=build/release make -e -C contracts/tranfr-lock build
# Values are read from ci.yml so this always checks what CI checks; quotes are optional there.
expected() { sed -n "s/^ *$1: *[\"']\{0,1\}\([0-9a-fx]*\)[\"']\{0,1\} *$/\1/p" .github/workflows/ci.yml; }
EXPECTED_SHA256=$(expected EXPECTED_SHA256)
EXPECTED_DATA_HASH=$(expected EXPECTED_DATA_HASH)
test -n "$EXPECTED_SHA256" && test -n "$EXPECTED_DATA_HASH"
actual_sha256=$(sha256sum build/release/tranfr-lock | cut -d' ' -f1)
actual_data_hash=$(python3 -c "import hashlib,sys; print('0x'+hashlib.blake2b(open(sys.argv[1],'rb').read(), digest_size=32, person=b'ckb-default-hash').hexdigest())" build/release/tranfr-lock)
echo "sha256:    $actual_sha256 (expected $EXPECTED_SHA256)"
echo "data_hash: $actual_data_hash (expected $EXPECTED_DATA_HASH)"
test "$actual_sha256" = "$EXPECTED_SHA256"
test "$actual_data_hash" = "$EXPECTED_DATA_HASH"
echo "HASH CHECK: PASS"
cargo test --workspace
echo "CI CONTRACT JOB: PASS"
