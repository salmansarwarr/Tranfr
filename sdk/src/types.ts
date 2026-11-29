import * as ccc from "@ckb-ccc/core";

/**
 * Parsed script args for a tranfr-lock cell (48 bytes total).
 * Per docs/spec.md §2:
 * - ownerLockHashPrefix: 20 bytes (first 20 bytes of the owner's lock hash)
 * - recipientLockHashPrefix: 20 bytes (first 20 bytes of the recipient's lock hash)
 * - deadlineSince: 8 bytes LE u64 (RFC 0017 absolute epoch-fraction format)
 *
 * Authorization is delegated: the lock has no witness of its own and
 * verifies no signature. A spend is authorized by the presence, elsewhere in
 * the transaction, of an input whose own lock hash starts with one of these
 * prefixes (docs/security-model.md).
 */
export interface TranfrArgs {
  ownerLockHashPrefix: ccc.Hex;
  recipientLockHashPrefix: ccc.Hex;
  deadlineSince: bigint;
}

/**
 * Configuration for the deployed Tranfr script on a specific network.
 */
export interface TranfrConfig {
  /** The code_hash of the deployed tranfr-lock script */
  codeHash: ccc.Hex;
  /** The hash_type of the deployed script ("type" or "data1") */
  hashType: ccc.HashType;
  /** Cell dependency pointing to the on-chain deployed contract binary */
  cellDep: ccc.CellDepLike;
}

/**
 * Live status of a Tranfr cell on-chain.
 */
export interface TranfrStatus {
  cell: ccc.Cell;
  ownerLockHashPrefix: ccc.Hex;
  recipientLockHashPrefix: ccc.Hex;
  deadlineSince: bigint;
  /**
   * Whether `deadlineSince` is absolute epoch-with-fraction. When false the
   * recipient can never claim (the owner still can), and `epochsRemaining`
   * is 0 without meaning "claimable".
   */
  deadlineValid: boolean;
  isClaimable: boolean;
  currentEpochSince: bigint;
  epochsRemaining: bigint;
  estimatedHoursRemaining: number;
}

/**
 * Parameters for creating a new Tranfr cell.
 */
export interface CreateTranfrParams {
  ownerLock: ccc.ScriptLike;
  recipientLock: ccc.ScriptLike;
  capacity: ccc.NumLike;
  durationEpochs?: bigint;
  /**
   * Accept a role lock the SDK recognizes as anyone-can-spend (always-success,
   * anyone-can-pay, Omnilock in anyone-can-pay mode) instead of refusing it.
   * Only for testing: anyone could then act in that role.
   */
  allowUnsafeLock?: boolean;
}

/**
 * Parameters for renewing a Tranfr cell.
 * Owner-mode spend of the existing cell into a new output with a freshly
 * computed deadline (and optionally a new recipient) — per docs/spec.md,
 * this is both "heartbeat" and "policy update"; there is no separate
 * on-chain renewal transaction type.
 */
export interface RenewTranfrParams {
  cell: ccc.Cell;
  /**
   * The owner's own signer. The builder adds one of this signer's cells as
   * an authorizing input (its lock hash must match the cell's
   * `owner_lock_hash_prefix`) and that signer signs the whole transaction;
   * that input can also cover the fee (docs/spec.md).
   */
  ownerSigner: ccc.Signer;
  /**
   * New period from now. Defaults to the cell's own period (deadline minus its
   * creation epoch), never less than DEFAULT_DURATION_EPOCHS, so a heartbeat
   * keeps a longer period instead of shortening it.
   */
  newDurationEpochs?: bigint;
  /** Allow a renewal whose new deadline is earlier than the current one. Off by default. */
  allowEarlierDeadline?: boolean;
  newRecipientLock?: ccc.ScriptLike;
  /**
   * Accept a role lock the SDK recognizes as anyone-can-spend (always-success,
   * anyone-can-pay, Omnilock in anyone-can-pay mode) instead of refusing it.
   * Only for testing: anyone could then act in that role.
   */
  allowUnsafeLock?: boolean;
  /** Fee rate in shannons/KB. Defaults to DEFAULT_FEE_RATE. */
  feeRate?: ccc.NumLike;
  /** Cell deps for the cell's type script, if it has one. Required in that case: they must be in the
   * transaction before it is signed. */
  cellDeps?: ccc.CellDepLike[];
}

/**
 * Parameters for claiming as recipient.
 */
export interface ClaimTranfrParams {
  cell: ccc.Cell;
  /**
   * The recipient's own signer. The builder adds one of this signer's cells
   * as an authorizing input (its lock hash must match the cell's
   * `recipient_lock_hash_prefix`) and that signer signs the whole
   * transaction; that input can also cover the fee, and (for a typed cell)
   * funds the recipient's new token cell (docs/spec.md).
   */
  recipientSigner: ccc.Signer;
  /** Destination lock for the claimed tokens (typed cell) or capacity (plain cell). Defaults to the recipient signer's own recommended lock. */
  toLock?: ccc.ScriptLike;
  /**
   * The owner's lock script (the owner's own wallet lock). **Required when
   * the cell carries a type script**: claiming a typed cell refunds its whole
   * capacity to the owner (docs/spec.md §5), but only a 20-byte prefix of the
   * owner's lock hash is stored on chain, so the matching lock can't be
   * derived and must be supplied. The SDK checks that its hash's prefix
   * equals the cell's `owner_lock_hash_prefix`.
   */
  ownerLock?: ccc.ScriptLike;
  /** Fee rate in shannons/KB. Defaults to DEFAULT_FEE_RATE. */
  feeRate?: ccc.NumLike;
  /** Cell deps for the cell's type script, if it has one. Required in that case: they must be in the
   * transaction before it is signed. */
  cellDeps?: ccc.CellDepLike[];
}

/**
 * Parameters for owner reclaiming the cell.
 */
export interface ReclaimTranfrParams {
  cell: ccc.Cell;
  /**
   * The owner's own signer. The builder adds one of this signer's cells as
   * an authorizing input (its lock hash must match the cell's
   * `owner_lock_hash_prefix`) and that signer signs the whole transaction;
   * that input can also cover the fee (docs/spec.md).
   */
  ownerSigner: ccc.Signer;
  /** Destination lock for the reclaimed capacity. Defaults to the owner signer's own recommended lock. */
  toLock?: ccc.ScriptLike;
  /** Fee rate in shannons/KB. Defaults to DEFAULT_FEE_RATE. */
  feeRate?: ccc.NumLike;
  /** Cell deps for the cell's type script, if it has one. Required in that case: they must be in the
   * transaction before it is signed. */
  cellDeps?: ccc.CellDepLike[];
}
