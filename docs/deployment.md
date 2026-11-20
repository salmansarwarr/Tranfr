# Deployment

## Status: DEPLOYED (Testnet) — input-presence authorization + cross-group refund fix (v2.1)

The lock binary with input-presence authorization (`docs/spec.md` v2: no
witness, no signature verification, 48-byte args) and the positional
refund-anchor fix for issue #1 (`docs/spec.md` §5.1, `docs/security-model.md`
§4.6) is deployed on CKB Testnet (Pudge) using a native Type ID type script,
and confirmed on-chain. `sdk/src/config.ts` (`TRANFR_TESTNET_CONFIG`) points
here.

## Deployment Details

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

## Previous deployments (superseded)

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
    txHash: "0x1175e0a9dc21bb1f1124ccf8532220722c8425e3cc9b31e4ec5406fe372e75aa",
    index: 0,
  },
  depType: "code",
};

const TRANFR_SCRIPT_CONFIG = {
  codeHash: "0xc1f89f48d3a7ffb3ba31958499ac8b3c8ff376bbaae8017d15420abef2c8fb99",
  hashType: "type",
};
```

## Build artifact

Current binary — input-presence authorization (`docs/spec.md` v2) with the
positional refund-anchor fix for issue #1:

| Field | Value |
|---|---|
| Binary | `build/release/tranfr-lock` |
| Build command | `mkdir -p build/release && BUILD_DIR=build/release make -e -C contracts/tranfr-lock build` |
| Rust toolchain | `1.98.1`, target `riscv64imac-unknown-none-elf` (pinned in `.github/workflows/ci.yml`'s `contract` job) |
| Dependency versions | `Cargo.lock` (repo root, tracked in git) |
| Size | 41096 bytes |
| sha256 | `3e3d91e0553412e6f33b2de0dab4767a166fc2f1e8522be7aeb3ea7762400bb7` |
| CKB data hash (blake2b-256, `ckb-default-hash`) | `0x83aab22191e0d0a4bf57c04c4aeb28d1eb368b4904e9a39c05333e2c0bb8e5b2` |

**Use that build command, not `make build CONTRACT=tranfr-lock`** (the
top-level Makefile's single-contract path): it always also runs `cargo build
-p tranfr-lock-sim`, which fails because no `native-simulators/tranfr-lock-sim`
crate exists in this repo. Calling the contract's own Makefile target
directly, as above, skips that and is the command CI and this table both
actually use — a passing CI run building the binary this way is therefore
evidence a checkout reproduces the deployed bytes, which it would not be if CI
quietly used a different path than what's documented here.

Independent rebuild comparison: rebuilt from commit `f6ae9f9937233db7db4352b9eccf6b54f9d80418`
with the command and toolchain above; sha256 and CKB data hash both matched
the table above and the deployed cell's `data_hash` exactly (verified
2026-11-20). The artifact and this comparison are archived at
`docs/evidence/tranfr-lock-rebuild-f6ae9f9.txt`.

Superseded binaries: input-presence pre-fix (v2) size 40824, sha256
`4e92e66d95b7430c88d22879d7f65ed7ca45534f8a9698a03384f272dc8ed1ce`, data hash
`0xaeded0bfb5503e0651bea0307e718fe94622182938fb1204ebaf7ea09c4c7fe7`;
signature-based (v1) typed-cell refund-rule binary size 109992, sha256
`71e3aaa4cc0612bdc616b0ce2da5a2d7cc80a365458c2320db32ab5a0ab3dcc9`, data hash
`0xf580ce5698d42198a615c4f582e4d24fd39fbb1109460980a070babe750b0a59`;
pre-refund binary size 108600, sha256
`866da13128580f22d9bcf713ffd1f2fb6286bf512e2870744ccdb9d7288feb0e`, data hash
`0x24a5f576896042fa4583b9536189edfd21731c3d82f29ba28395a8145d77da3d`.

These hashes are from a local `clang-14` release build; a reproducible Docker
build (`scripts/reproducible_build_docker`) may differ, in which case re-derive
the three values and update `scripts/deploy.ts`'s `EXPECTED_*` constants, which
are display-only and don't block deployment.

## Deployment Script

A reproducible deployment script powered by `@ckb-ccc/core` is located at `scripts/deploy.ts`. It deploys the compiled binary to CKB testnet using native Type ID (`hash_type = type`) so the deployed contract reference remains upgradeable.

### Prerequisites

- Build artifact: `build/release/tranfr-lock` (41,096 bytes, current input-presence-authorization binary with the issue #1 refund fix)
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
2. Input-presence-authorization binary (v2), with the positional refund-anchor fix for issue #1, deployed with Type ID script to preserve upgradeability.
3. Broadcasted and confirmed: tx `0x1175e0a9dc21bb1f1124ccf8532220722c8425e3cc9b31e4ec5406fe372e75aa`.
4. Type ID `code_hash`: `0xc1f89f48d3a7ffb3ba31958499ac8b3c8ff376bbaae8017d15420abef2c8fb99`.

