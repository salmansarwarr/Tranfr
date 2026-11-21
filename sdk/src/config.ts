import * as ccc from "@ckb-ccc/core";
import { TranfrConfig } from "./types.js";

/**
 * Official testnet deployment configuration for Tranfr.
 * Reference: docs/deployment.md
 *
 * This is the input-presence-authorization binary (docs/spec.md v2,
 * 48-byte args, no witness) with the positional (per-group) refund-output
 * fix for issue #1 (docs/security-model.md §5.2) — the same contract source
 * as the prior deployment, redeployed from a reproducible build (path-remapped,
 * pinned rustc 1.98.1, committed Cargo.lock) because the prior deployment's
 * binary embedded its builder's file paths and could not be reproduced
 * anywhere else. Prior deployments are kept as superseded in
 * docs/deployment.md's "previous deployments" section.
 */
export const TRANFR_TESTNET_CONFIG: TranfrConfig = {
  codeHash: "0x7d7d5a86026e7c65e173db3d8915201d7879612ad4afcb28c7a4ae73288d5080",
  hashType: "type",
  cellDep: {
    outPoint: {
      txHash: "0x36a799b1c9fa28841bb45b26822d70e0904d972dd18680c58a8841b2d80a6c06",
      index: 0,
    },
    depType: "code",
  },
};

/**
 * Default duration in epochs (~90 days).
 * Derived empirically from testnet and mainnet live epoch data (docs/epoch-length.md):
 * 40 transitions averaged 4.0006h on testnet -> 540 epochs ≈ 90 days.
 */
export const DEFAULT_DURATION_EPOCHS = 540n;

/**
 * Nominal hours per epoch for client-side display approximations.
 * Note: per docs/epoch-length.md, actual countdown calculations query live RPC tip
 * to track dynamic difficulty adjustments.
 */
export const NOMINAL_HOURS_PER_EPOCH = 4.0;

/**
 * Default fee rate in shannons/KB for owner-reclaim/recipient-claim/renew spends,
 * matching ckb-cli's conventional minimum fee rate.
 */
export const DEFAULT_FEE_RATE = 1000n;

/**
 * Minimum occupied capacity of a plain (untyped) Tranfr cell: 8 (capacity) +
 * 32 (lock code_hash) + 1 (lock hash_type) + 48 (lock args) = 89 CKB.
 */
export const MIN_TRANFR_CELL_CAPACITY = 89n * 100_000_000n;
