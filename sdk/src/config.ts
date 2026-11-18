import * as ccc from "@ckb-ccc/core";
import { TranfrConfig } from "./types.js";

/**
 * Official testnet deployment configuration for Tranfr.
 * Reference: docs/deployment.md
 *
 * This is the input-presence-authorization binary (docs/spec.md v2,
 * 48-byte args, no witness) with the positional (per-group) refund-output
 * fix for issue #1 (docs/security-model.md §5.2). Prior deployments are kept
 * as superseded in docs/deployment.md's "previous deployments" section.
 */
export const TRANFR_TESTNET_CONFIG: TranfrConfig = {
  codeHash: "0xc1f89f48d3a7ffb3ba31958499ac8b3c8ff376bbaae8017d15420abef2c8fb99",
  hashType: "type",
  cellDep: {
    outPoint: {
      txHash: "0x1175e0a9dc21bb1f1124ccf8532220722c8425e3cc9b31e4ec5406fe372e75aa",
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
