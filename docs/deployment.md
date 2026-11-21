# Deployment

## Status: DEPLOYED (Testnet) — input-presence authorization + cross-group refund fix (v2.1), reproducible build

The lock binary with input-presence authorization (`docs/spec.md` v2: no
witness, no signature verification, 48-byte args) and the positional
refund-anchor fix for issue #1 (`docs/spec.md` §5.1, `docs/security-model.md`
§4.6) is deployed on CKB Testnet (Pudge) using a native Type ID type script,
and confirmed on-chain. `sdk/src/config.ts` (`TRANFR_TESTNET_CONFIG`) points
here.

This redeploys the *same contract source* as the v2.1 entry under "Previous
deployments" below, for build-reproducibility reasons only (no behavior
change). That binary embedded its builder's absolute file paths and could
not be rebuilt byte-for-byte anywhere else; this one is built with those
paths remapped out and has been reproduced in two separate build
environments (`docs/evidence/tranfr-lock-reproducible-build.txt`).

## Deployment Details

| Field | Value |
|---|---|
| Network / Genesis | `ckb_testnet` (`0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606`) |
| Transaction Hash (`tx_hash`) | `0x36a799b1c9fa28841bb45b26822d70e0904d972dd18680c58a8841b2d80a6c06` (current cell dep) |
| Output Index | `0` |
| Cell Capacity | 40,974 CKB (`4097400000000` Shannons) |
| `code_hash` (Type ID) | `0x7d7d5a86026e7c65e173db3d8915201d7879612ad4afcb28c7a4ae73288d5080` |
| `hash_type` | `type` |
| Binary Data Hash (`data_hash`) | `0xb4171af7b8293e3e702cd0b2df5fac861717011381e2909aa66d3f36c0d25493` |
| Binary size / sha256 | 40848 bytes / `95c715892d1932c7b7bde737e775bf748494380991de8b5cb1b792ecdc036e8f` |
| Explorer Link | [View on CKB Testnet Explorer](https://pudge.explorer.nervos.org/transaction/0x36a799b1c9fa28841bb45b26822d70e0904d972dd18680c58a8841b2d80a6c06) |

Deployer address (funded the deployment, owns the code cell): `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqvap25ph43qd3f7yxtgmmqwa343hgj2mpsh6ct9r`.

How this cell got here, in order (all 2026-11-21):

1. Type ID code cell first created in tx
   `0x6e4ef1ecfb4ef2f051d3c440385b63e5485aa31c15f2517c009b77a6faa3194a`
   holding a `cargo clean` build of the same source (41360 bytes, data hash
   `0xa25379ce0671a8032315fc8e8b63fbca783166c95cef7c5ef633a26ad9c36368`).
   That build was clean but still embedded this machine's file paths, so it
   still wasn't reproducible elsewhere (`docs/evidence/tranfr-lock-rebuild-6e44d3c.txt`).
2. Upgraded in place (Type ID, same `code_hash`) in tx
   `0x36a799b1c9fa28841bb45b26822d70e0904d972dd18680c58a8841b2d80a6c06` to
   the path-remapped, reproducible binary above. No Tranfr cells had been
   created against step 1's binary, so the upgrade affected nothing.

## Previous deployments (superseded)

### Input-presence authorization binary, cross-group refund fix (v2.1) — build not reproducible

| Field | Value |
|---|---|
| Network / Genesis | `ckb_testnet` (`0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606`) |
| Transaction Hash (`tx_hash`) | `0x1175e0a9dc21bb1f1124ccf8532220722c8425e3cc9b31e4ec5406fe372e75aa` |
| Output Index | `0` |
| Cell Capacity | 41,222 CKB (`4122200000000` Shannons) |
| `code_hash` (Type ID) | `0xc1f89f48d3a7ffb3ba31958499ac8b3c8ff376bbaae8017d15420abef2c8fb99` |
| `hash_type` | `type` |
| Binary Data Hash (`data_hash`) | `0x83aab22191e0d0a4bf57c04c4aeb28d1eb368b4904e9a39c05333e2c0bb8e5b2` |
| Explorer Link | [View on CKB Testnet Explorer](https://pudge.explorer.nervos.org/transaction/0x1175e0a9dc21bb1f1124ccf8532220722c8425e3cc9b31e4ec5406fe372e75aa) |

Deployer address (funded the deployment): `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqdm7gujnrfnth52k8s52025ks2m7qw53msgda5lj`.

**Why this is superseded, not just an older version:** it can't be
independently verified. A genuine `cargo clean` rebuild of the identical,
unchanged contract source on 2026-11-21 produced a *different* binary (size
41360 vs. 41096, sha256 `8348b71d…96d1b` vs. `3e3d91e0…00bb7`). The binary
embeds the absolute paths of whatever machine built it (`~/.cargo/registry/…`,
the rustup toolchain directory) in panic-location strings that survive
stripping, so its bytes depend on its builder's home directory and toolchain
directory name — neither of which was recorded. The earlier "independent
rebuild" record for this binary (`docs/evidence/tranfr-lock-rebuild-f6ae9f9.txt`)
was not actually independent: it reused a cached `target/`, which is why the
discrepancy went unnoticed. The contract source did not change; this is
purely a build-reproducibility gap, not a behavioral difference.

### Input-presence authorization binary, pre-fix (v2)

| Field | Value |
|---|---|
| Network / Genesis | `ckb_testnet` (`0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606`) |
| Transaction Hash (`tx_hash`) | `0x516169c86bac14191f041c01d4fc1d956aa805aa565b58e095622741e07d9fbc` |
| Output Index | `0` |
| `code_hash` (Type ID) | `0x6a9b9b42c5784f18f10ed0ba924ec9e83dcdbef19bcbd959bae926d6e85799fb` |
| `hash_type` | `type` |
| Binary Data Hash (`data_hash`) | `0xaeded0bfb5503e0651bea0307e718fe94622182938fb1204ebaf7ea09c4c7fe7` |
| Explorer Link | [View on CKB Testnet Explorer](https://pudge.explorer.nervos.org/transaction/0x516169c86bac14191f041c01d4fc1d956aa805aa565b58e095622741e07d9fbc) |

This is the version with the cross-lock-group refund gap tracked in issue #1
(fixed in the current deployment above).

## Previous deployments (superseded — signature-based lock, v1)

### Typed-cell refund-rule binary (most recent v1 deployment)

| Field | Value |
|---|---|
| Network / Genesis | `ckb_testnet` (`0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606`) |
| Transaction Hash (`tx_hash`) | `0xd0e66d4f3c401a949b8baa1f15fd11fcbdb5625542b58ff20b40bfdaac7969a6` |
| Output Index | `0` |
| Cell Capacity | 110,118 CKB (`11011800000000` Shannons) |
| `code_hash` (Type ID) | `0x258d2a85b854c9a1ae9824a2c60aa88e32a95d81a9386f734275629918dd757a` |
| `hash_type` | `type` |
| Binary Data Hash (`data_hash`) | `0xf580ce5698d42198a615c4f582e4d24fd39fbb1109460980a070babe750b0a59` |
| Explorer Link | [View on CKB Testnet Explorer](https://pudge.explorer.nervos.org/transaction/0xd0e66d4f3c401a949b8baa1f15fd11fcbdb5625542b58ff20b40bfdaac7969a6) |

### Pre-refund binary (earliest v1 deployment)

| Field | Value |
|---|---|
| Network / Genesis | `ckb_testnet` (`0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606`) |
| Transaction Hash (`tx_hash`) | `0x0d0eb86d886c4c0f0981489498c68aba8bc914a946bbbf11ceec8c13ce442c08` |
| Output Index | `0` |
| Cell Capacity | 108,726 CKB (`10872600000000` Shannons) |
| `code_hash` (Type ID) | `0xffc6b1c122037a97c18878f583ab789ea7f6cf3a1febc1e02e4fd9f36c442bfd` |
| `hash_type` | `type` |
| Type ID Script Args | `0xb7dde334fbb3c3d0eb9bda670ad406922c09a8fa000b51f7b140078ff115d3dc` |
| Binary Data Hash (`data_hash`) | `0x24a5f576896042fa4583b9536189edfd21731c3d82f29ba28395a8145d77da3d` |
| Block Number | 22,699,494 (`0x15a5de6`) |
| Block Hash | `0x938a882707c2df43a872879d08af578e3d1aeee6e064b8b0ef8a51436cb89309` |
| Explorer Link | [View on CKB Testnet Explorer](https://pudge.explorer.nervos.org/transaction/0x0d0eb86d886c4c0f0981489498c68aba8bc914a946bbbf11ceec8c13ce442c08) |

## Cell Dep Reference for Transactions

To use `tranfr-lock` in CKB transactions:

```typescript
const TRANFR_CELL_DEP = {
  outPoint: {
    txHash: "0x36a799b1c9fa28841bb45b26822d70e0904d972dd18680c58a8841b2d80a6c06",
    index: 0,
  },
  depType: "code",
};

const TRANFR_SCRIPT_CONFIG = {
  codeHash: "0x7d7d5a86026e7c65e173db3d8915201d7879612ad4afcb28c7a4ae73288d5080",
  hashType: "type",
};
```

## Build artifact

Current binary — input-presence authorization (`docs/spec.md` v2) with the
positional refund-anchor fix for issue #1, same contract source as before,
redeployed for build reproducibility (see "Status" above):

| Field | Value |
|---|---|
| Binary | `build/release/tranfr-lock` |
| Build command | `cargo clean && mkdir -p build/release && CLANG=clang-14 BUILD_DIR=build/release make -e -C contracts/tranfr-lock build` |
| Rust toolchain | `1.98.1`, target `riscv64imac-unknown-none-elf` (pinned in `.github/workflows/ci.yml`'s `contract` job) |
| C toolchain | `clang-14` / `llvm-ar-14` / `llvm-objcopy-14` (Ubuntu 22.04 packages; the CI `contract` job runs on `ubuntu-22.04` for the same ones). Set `CLANG=clang-14` explicitly: `scripts/find_clang` otherwise picks any clang 16+ it finds first |
| Dependency versions | `Cargo.lock` (repo root, tracked in git) |
| Path remapping | `contracts/tranfr-lock/Makefile` (`REPRO_RUSTFLAGS`) |
| Size | 40848 bytes |
| sha256 | `95c715892d1932c7b7bde737e775bf748494380991de8b5cb1b792ecdc036e8f` |
| CKB data hash (blake2b-256, `ckb-default-hash`) | `0xb4171af7b8293e3e702cd0b2df5fac861717011381e2909aa66d3f36c0d25493` |

**Why path remapping is required.** Panic-location strings (file paths of
inlined `core`/`alloc` and dependency code) survive `llvm-objcopy
--strip-all`, so without remapping the binary embeds the builder's
`~/.cargo/registry/…` path, the rustup toolchain directory (whose name is
`stable-x86_64-…` or `1.98.1-x86_64-…` depending on how it was installed) and
the checkout path. The Makefile rewrites those three prefixes to `/cargo`,
`/rustc` and `/tranfr`; `strings build/release/tranfr-lock | grep /home`
should print nothing.

**Reproduction record:** two `cargo clean` builds on 2026-11-21, in
environments that differ in checkout path, `HOME`, `CARGO_HOME` and rustup
toolchain directory name, produced the same 40848 bytes and the same sha256 —
see `docs/evidence/tranfr-lock-reproducible-build.txt`. The on-chain code cell
was compared byte-for-byte against that build after the upgrade and matches.
CI rebuilds from clean on every push and fails if either hash differs.
Not yet recorded: a rebuild on a physically separate machine other than CI.

**Use that build command, not `make build CONTRACT=tranfr-lock`** (the
top-level Makefile's single-contract path): it always also runs `cargo build
-p tranfr-lock-sim`, which fails because no `native-simulators/tranfr-lock-sim`
crate exists in this repo. Calling the contract's own Makefile target
directly, as above, skips that and is the command CI and this table both
actually use.

**Superseded rebuild records, kept rather than deleted:**

- `docs/evidence/tranfr-lock-rebuild-f6ae9f9.txt` (2026-11-20) claimed an
  independent rebuild of the prior deployment but reused a cached `target/`
  (0.13s build, nothing recompiled). It was wrong.
- `docs/evidence/tranfr-lock-rebuild-6e44d3c.txt` (2026-11-21) is the first
  genuinely clean build (38.2s, every dependency recompiled). It showed the
  prior deployment couldn't be reproduced, but its own binary (41360 bytes,
  sha256 `8348b71d…96d1b`) still embedded this machine's paths, so it was
  only briefly deployed before being upgraded to the remapped build above.

Superseded binaries (before the reproducibility fix, listed for historical
reference only — none of these were independently verified): v2.1 prior
deployment size 41096, sha256
`3e3d91e0553412e6f33b2de0dab4767a166fc2f1e8522be7aeb3ea7762400bb7`, data hash
`0x83aab22191e0d0a4bf57c04c4aeb28d1eb368b4904e9a39c05333e2c0bb8e5b2`;
input-presence pre-fix (v2) size 40824, sha256
`4e92e66d95b7430c88d22879d7f65ed7ca45534f8a9698a03384f272dc8ed1ce`, data hash
`0xaeded0bfb5503e0651bea0307e718fe94622182938fb1204ebaf7ea09c4c7fe7`;
signature-based (v1) typed-cell refund-rule binary size 109992, sha256
`71e3aaa4cc0612bdc616b0ce2da5a2d7cc80a365458c2320db32ab5a0ab3dcc9`, data hash
`0xf580ce5698d42198a615c4f582e4d24fd39fbb1109460980a070babe750b0a59`;
pre-refund binary size 108600, sha256
`866da13128580f22d9bcf713ffd1f2fb6286bf512e2870744ccdb9d7288feb0e`, data hash
`0x24a5f576896042fa4583b9536189edfd21731c3d82f29ba28395a8145d77da3d`.

If the contract source, `Cargo.lock`, the toolchain pin or the Makefile's
flags change, the binary changes: rebuild from clean, then update
`scripts/deploy.ts`'s `EXPECTED_*` constants, the hash-check step in
`.github/workflows/ci.yml`, this table, and (after redeploying or upgrading)
`sdk/src/config.ts`. `scripts/reproducible_build_docker` is the upstream
template's Docker build and has not been checked against these hashes.

## Deployment Script

A reproducible deployment script powered by `@ckb-ccc/core` is located at `scripts/deploy.ts`. It deploys the compiled binary to CKB testnet using native Type ID (`hash_type = type`) so the deployed contract reference remains upgradeable.

### Prerequisites

- Build artifact: `build/release/tranfr-lock` (40,848 bytes, current input-presence-authorization binary with the issue #1 refund fix, reproducible build)
- To replace the binary in the existing code cell instead of deploying a new one (keeps the `code_hash`, reuses the cell's capacity): `npx tsx scripts/deploy.ts --upgrade <txHash>:<index>`
- Node.js & dependencies (`npm install`)
- A funded CKB testnet private key with at least ~41,000 CKB (to cover cell capacity + tx fee). Faucet available at: [https://faucet.nervos.org/](https://faucet.nervos.org/).

### Running the Deployment

```bash
# 1. Validate environment, hashes, and network RPC without broadcasting
npm run deploy

# 2. Dry-run with an account to verify balance and derived address
npx tsx scripts/deploy.ts --key 0x<YOUR_PRIVATE_KEY> --dry-run

# 3. Broadcast deployment transaction to testnet and update this doc
CKB_TESTNET_PRIVATE_KEY=0x<YOUR_PRIVATE_KEY> npm run deploy
```

## Status: Complete

1. Official testnet identity confirmed: `ckb_testnet`, genesis `0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606`.
2. Input-presence-authorization binary (v2), with the positional refund-anchor fix for issue #1, built from a verified-clean tree and deployed with Type ID script to preserve upgradeability.
3. Broadcasted and confirmed: deployed in tx `0x6e4ef1ecfb4ef2f051d3c440385b63e5485aa31c15f2517c009b77a6faa3194a`, then upgraded in place (Type ID) to the reproducible binary in tx `0x36a799b1c9fa28841bb45b26822d70e0904d972dd18680c58a8841b2d80a6c06`, which is the current cell dep.
4. Type ID `code_hash`: `0x7d7d5a86026e7c65e173db3d8915201d7879612ad4afcb28c7a4ae73288d5080`.

