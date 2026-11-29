import * as ccc from "@ckb-ccc/core";
import {
  TranfrConfig,
  TranfrStatus,
  CreateTranfrParams,
  RenewTranfrParams,
  ClaimTranfrParams,
  ReclaimTranfrParams,
} from "./types.js";
import {
  TRANFR_TESTNET_CONFIG,
  NOMINAL_HOURS_PER_EPOCH,
  DEFAULT_DURATION_EPOCHS,
  DEFAULT_FEE_RATE,
  MIN_TRANFR_CELL_CAPACITY,
} from "./config.js";
import { encodeArgs, decodeArgs, lockHashPrefix } from "./codec.js";
import {
  packSince,
  recipientPathEligible,
  EPOCH_FRACTION_FLAG,
  MAX_SINCE_EPOCH_NUMBER,
} from "./since-cmp.js";

const SINCE_EPOCH_VALUE_MASK = 0x00ff_ffff_ffff_ffffn;

/**
 * Rejects a duration (in epochs) that is zero, negative, non-integer, or so
 * large that adding it to the current tip epoch couldn't possibly fit the
 * 24-bit epoch field `packSince` packs into — failing here, with the
 * parameter name in the message, is far more useful to a caller than
 * `packSince` throwing deep inside `createTranfr`/`renewTranfr`.
 */
function validateDurationEpochs(epochs: bigint, label: string): void {
  if (typeof epochs !== "bigint" || !Number.isInteger(Number(epochs)) || epochs <= 0n) {
    throw new Error(`${label} must be a positive whole number of epochs, got ${epochs}`);
  }
  if (epochs > MAX_SINCE_EPOCH_NUMBER) {
    throw new Error(`${label} (${epochs}) is too large to fit the 24-bit since epoch field (max ${MAX_SINCE_EPOCH_NUMBER})`);
  }
}

/**
 * Rejects a computed deadline epoch that doesn't fit the 24-bit epoch field
 * `packSince` packs into. Unlike `validateDurationEpochs`, this catches the
 * case where the duration itself was in range but the *current tip epoch
 * plus* that duration isn't (`packSince` would otherwise throw this same
 * error, just without the deadline-specific wording).
 */
function validateDeadlineEpoch(epoch: ccc.Epoch, label: string): void {
  if (BigInt(epoch.integer) > MAX_SINCE_EPOCH_NUMBER) {
    throw new Error(
      `${label} (epoch ${epoch.integer}) is too large to fit the 24-bit since epoch field (max ${MAX_SINCE_EPOCH_NUMBER})`,
    );
  }
}

/** Omnilock's "omni lock flags" byte (args[21]): bit 1 turns on anyone-can-pay mode. */
const OMNILOCK_ACP_FLAG = 0x02;
const OMNILOCK_FLAGS_OFFSET = 21;

async function knownScriptIs(client: ccc.Client, lock: ccc.Script, known: ccc.KnownScript): Promise<boolean> {
  const info = await client.getKnownScript(known).catch(() => undefined);
  return info !== undefined && lock.codeHash === info.codeHash && lock.hashType === info.hashType;
}

/**
 * Authorization is delegated (docs/security-model.md §2.4): the lock verifies
 * no signature of its own, so the security of a role is exactly the security
 * of whatever lock its holder picked. A lock whose cells anyone can put in a
 * transaction hands that role to everyone. Returns why `lockLike` is such a
 * lock, or undefined when it isn't one this SDK recognizes:
 *
 * - `always-success`: anyone can spend it outright.
 * - anyone-can-pay, and Omnilock with its anyone-can-pay flag: anyone can
 *   spend such a cell without a signature as long as they return at least its
 *   capacity to the same lock, so including it as an input costs them nothing.
 *   CCC's CKB-key signers list ACP addresses among a wallet's own addresses.
 *
 * Best effort: a lock this doesn't recognize isn't thereby safe.
 */
export async function unsafeLockReason(client: ccc.Client, lockLike: ccc.ScriptLike): Promise<string | undefined> {
  const lock = ccc.Script.from(lockLike);
  if (await knownScriptIs(client, lock, ccc.KnownScript.AlwaysSuccess)) {
    return "it is an always-success lock, which anyone can spend";
  }
  if (await knownScriptIs(client, lock, ccc.KnownScript.AnyoneCanPay)) {
    return "it is an anyone-can-pay address, whose cells anyone can spend by topping them up";
  }
  if (await knownScriptIs(client, lock, ccc.KnownScript.OmniLock)) {
    const args = ccc.bytesFrom(lock.args);
    if (args.length > OMNILOCK_FLAGS_OFFSET && (args[OMNILOCK_FLAGS_OFFSET] & OMNILOCK_ACP_FLAG) !== 0) {
      return "it is an Omnilock address in anyone-can-pay mode, whose cells anyone can spend by topping them up";
    }
  }
  return undefined;
}

/**
 * Refuses a role lock `unsafeLockReason` recognizes, unless the caller sets
 * `allowUnsafeLock` (then it only warns). Used where a role is *named*
 * (create, renew with a new recipient), never where an existing role spends:
 * the holder of a policy that already names such a lock must still be able
 * to reclaim it.
 */
async function assertSafeRoleLock(
  client: ccc.Client,
  lockLike: ccc.ScriptLike,
  role: "owner" | "recipient",
  allowUnsafeLock: boolean | undefined,
): Promise<void> {
  const reason = await unsafeLockReason(client, lockLike);
  if (!reason) return;
  const message =
    `The ${role} lock can't safely hold the ${role} role: ${reason}. Anyone could then act as ${role}, ` +
    "not just the intended party.";
  if (!allowUnsafeLock) throw new Error(`${message} Use a normal signing address, or set allowUnsafeLock for testing.`);
  console.warn(message);
}

/** Warns (never throws) when `lockLike` is a lock `unsafeLockReason` recognizes. */
export async function warnIfUnsafeLock(
  client: ccc.Client,
  lockLike: ccc.ScriptLike,
  role: "owner" | "recipient",
): Promise<void> {
  const reason = await unsafeLockReason(client, lockLike);
  if (reason) console.warn(`The ${role} lock is unsafe for this role: ${reason}. Anyone could act as ${role}.`);
}

/** Whether `deadlineSince` is absolute epoch-with-fraction, the only encoding the recipient path accepts. */
export function isValidDeadlineSince(deadlineSince: bigint): boolean {
  return deadlineSince >> 56n === EPOCH_FRACTION_FLAG;
}

/**
 * High-level Tranfr SDK client built on top of CCC (ckb-devrel/ccc).
 * Handles script construction, network RPC interaction, and cell querying.
 */
export class TranfrClient {
  public readonly client: ccc.Client;
  public readonly config: TranfrConfig;

  constructor(options?: { client?: ccc.Client; config?: TranfrConfig }) {
    this.client = options?.client ?? new ccc.ClientPublicTestnet();
    this.config = options?.config ?? TRANFR_TESTNET_CONFIG;
  }

  /**
   * Constructs the on-chain Tranfr lock Script instance with the specified args.
   */
  public getScript(args: ccc.Hex): ccc.Script {
    return new ccc.Script(this.config.codeHash, this.config.hashType, args);
  }

  /**
   * Returns the CellDep needed to execute transactions spending tranfr-lock cells.
   */
  public getCellDep(): ccc.CellDep {
    return ccc.CellDep.from(this.config.cellDep);
  }

  /**
   * Fetches the current tip epoch information from the connected CKB node.
   */
  public async getTipEpoch(): Promise<ccc.Epoch> {
    const header = await this.client.getTipHeader();
    return header.epoch;
  }

  /**
   * Packs a ccc.Epoch into a Tranfr/RFC-0017-shaped absolute epoch-with-fraction
   * `since` bigint — the same shape as `deadline_since` (docs/spec.md §4).
   */
  private epochToSince(epoch: ccc.Epoch): bigint {
    return packSince(EPOCH_FRACTION_FLAG, BigInt(epoch.integer), BigInt(epoch.numerator), BigInt(epoch.denominator));
  }

  /**
   * Checks whether a recipient claim against `deadlineSince` would be
   * accepted by the script *right now*, by fetching the live tip epoch and
   * running it through the same verified comparison (`recipientPathEligible`)
   * the lock script itself uses — a single source of truth, not a third
   * reimplementation (docs/spec.md §5).
   */
  public async isRecoveryEligible(deadlineSince: bigint): Promise<boolean> {
    const tipEpoch = await this.getTipEpoch();
    const currentSince = this.epochToSince(tipEpoch);
    return recipientPathEligible(currentSince, deadlineSince);
  }

  /**
   * Throws unless `cell` is locked by this client's configured deployment
   * (code hash and hash type). Every builder calls it, so a cell from another
   * deployment or another lock fails here, with the reason, instead of
   * producing a transaction the chain rejects.
   */
  public assertTranfrCell(cell: ccc.Cell): void {
    const lock = cell.cellOutput.lock;
    if (lock.codeHash !== this.config.codeHash || lock.hashType !== this.config.hashType) {
      throw new Error(
        `not a Tranfr cell: its lock is ${lock.codeHash} (${lock.hashType}), not this deployment's ` +
          `${this.config.codeHash} (${this.config.hashType})`,
      );
    }
  }

  /**
   * Fetches the live Tranfr cell, decodes its lock args, and combines that
   * with `isRecoveryEligible` to report its current status.
   */
  public async getTranfrStatus(cellOutPoint: ccc.OutPointLike): Promise<TranfrStatus> {
    // getCell would also return already-spent cells; status must reflect the live set.
    const cell = await this.client.getCellLive(cellOutPoint, true);
    if (!cell) {
      const outPoint = ccc.OutPoint.from(cellOutPoint);
      throw new Error(`No live Tranfr cell at ${outPoint.txHash}:${outPoint.index} (not found or already spent)`);
    }

    this.assertTranfrCell(cell);

    const args = decodeArgs(cell.cellOutput.lock.args);
    const deadlineValid = isValidDeadlineSince(args.deadlineSince);
    const tipEpoch = await this.getTipEpoch();
    const currentEpochSince = this.epochToSince(tipEpoch);
    const isClaimable = recipientPathEligible(currentEpochSince, args.deadlineSince);

    let epochsRemaining = 0n;
    if (!isClaimable && deadlineValid) {
      const deadlineEpoch = ccc.Epoch.fromNum(args.deadlineSince & SINCE_EPOCH_VALUE_MASK);
      const remaining = deadlineEpoch.sub(tipEpoch).normalizeCanonical();
      const wholeRemaining = BigInt(remaining.integer);
      const hasPartialEpoch = BigInt(remaining.numerator) > 0n;
      epochsRemaining = wholeRemaining < 0n ? 0n : wholeRemaining + (hasPartialEpoch ? 1n : 0n);
    }

    return {
      cell,
      ownerLockHashPrefix: args.ownerLockHashPrefix,
      recipientLockHashPrefix: args.recipientLockHashPrefix,
      deadlineSince: args.deadlineSince,
      deadlineValid,
      isClaimable,
      currentEpochSince,
      epochsRemaining,
      estimatedHoursRemaining: Number(epochsRemaining) * NOMINAL_HOURS_PER_EPOCH,
    };
  }

  /**
   * Builds a tx with one Tranfr output whose args embed
   * `deadlineSince = currentEpoch + durationEpochs` (default: DEFAULT_DURATION_EPOCHS,
   * the ~90-day value from docs/epoch-length.md). Returns an incomplete
   * transaction — the caller still needs to fund it (`completeInputsByCapacity`),
   * pay the fee (`completeFeeBy`), sign with their own wallet signer, and send it;
   * this function never hand-rolls that funding/signing flow.
   */
  public async createTranfr(params: CreateTranfrParams): Promise<ccc.Transaction> {
    const capacity = ccc.numFrom(params.capacity);
    if (capacity < MIN_TRANFR_CELL_CAPACITY) {
      throw new Error(
        `capacity (${capacity} shannons) is below the Tranfr cell's minimum occupied capacity of ` +
          `${MIN_TRANFR_CELL_CAPACITY} shannons (89 CKB, for 48-byte lock args)`,
      );
    }

    await assertSafeRoleLock(this.client, params.ownerLock, "owner", params.allowUnsafeLock);
    await assertSafeRoleLock(this.client, params.recipientLock, "recipient", params.allowUnsafeLock);
    const durationEpochs = params.durationEpochs ?? DEFAULT_DURATION_EPOCHS;
    validateDurationEpochs(durationEpochs, "durationEpochs");

    const tipEpoch = await this.getTipEpoch();
    const deadlineEpoch = tipEpoch.add({ integer: durationEpochs, numerator: 0n, denominator: 1n });
    validateDeadlineEpoch(deadlineEpoch, "createTranfr deadline");
    const deadlineSince = packSince(
      EPOCH_FRACTION_FLAG,
      BigInt(deadlineEpoch.integer),
      BigInt(deadlineEpoch.numerator),
      BigInt(deadlineEpoch.denominator),
    );

    const args = encodeArgs({
      ownerLockHashPrefix: lockHashPrefix(params.ownerLock),
      recipientLockHashPrefix: lockHashPrefix(params.recipientLock),
      deadlineSince,
    });

    const tx = ccc.Transaction.from({
      outputs: [{ lock: this.getScript(args), capacity: params.capacity }],
      outputsData: ["0x"],
    });
    tx.addCellDeps(this.getCellDep());

    return tx;
  }

  /**
   * The cell's own period: its deadline minus the epoch of the block that
   * committed it, rounded up, and never below the 90-day default. The args
   * store only the deadline, so the period has to be recovered from the chain.
   */
  private async defaultRenewalEpochs(cell: ccc.Cell, deadline: ccc.Epoch): Promise<bigint> {
    const committed = await this.client.getTransaction(cell.outPoint.txHash);
    const header = committed?.blockHash ? await this.client.getHeaderByHash(committed.blockHash) : undefined;
    if (!header) {
      throw new Error(
        "Can't find the block that committed this Tranfr cell to work out its period; pass newDurationEpochs explicitly",
      );
    }

    const period = deadline.sub(header.epoch).normalizeCanonical();
    const whole = BigInt(period.integer);
    const periodEpochs = whole < 0n ? 0n : whole + (BigInt(period.numerator) > 0n ? 1n : 0n);
    return periodEpochs > DEFAULT_DURATION_EPOCHS ? periodEpochs : DEFAULT_DURATION_EPOCHS;
  }

  /**
   * A spend must carry the cell deps of a type script on the cell so it can
   * run. They have to be added here, before signing, since the signature
   * covers the cell deps and callers can't append them afterwards.
   */
  private addSpendCellDeps(tx: ccc.Transaction, cell: ccc.Cell, extraCellDeps: ccc.CellDepLike[] | undefined) {
    tx.addCellDeps(this.getCellDep());
    if (cell.cellOutput.type && !extraCellDeps?.length) {
      throw new Error(
        "This Tranfr cell has a type script; pass that script's cell deps via `cellDeps` " +
          "so the transaction can run it",
      );
    }
    if (extraCellDeps?.length) tx.addCellDeps(extraCellDeps);
  }

  /**
   * Adds the authorizing input for `role`. A `ccc.Signer` can expose several
   * addresses (a wallet managing more than one account), and
   * `completeInputsAddOne`/`findCells` search across *all* of them — so
   * without this, the cell added to authorize the spend could come from an
   * address that doesn't match `expectedLockHashPrefix` at all, producing a
   * transaction that signs successfully but the lock rejects on-chain
   * (`ERR_NO_AUTHORIZING_INPUT`). This instead picks the one address of the
   * signer's that actually matches the role recorded on the cell, and fails
   * fast, client-side, when the signer has none.
   */
  private async addRoleAuthorizingInput(
    tx: ccc.Transaction,
    signer: ccc.Signer,
    expectedLockHashPrefix: ccc.Hex,
    role: "owner" | "recipient",
  ): Promise<ccc.Script> {
    const addresses = await signer.getAddressObjs();
    const match = addresses.find((address) => lockHashPrefix(address.script) === expectedLockHashPrefix);
    if (!match) {
      throw new Error(
        `The ${role} signer has no address matching this policy's ${role} lock ` +
          `(prefix ${expectedLockHashPrefix}); authorizing this spend needs an input locked exactly to that address.`,
      );
    }

    for await (const cell of this.client.findCellsOnChain({
      script: match.script,
      scriptType: "lock",
      scriptSearchMode: "exact",
      filter: { scriptLenRange: [0, 1], outputDataLenRange: [0, 1] },
    })) {
      if (tx.inputs.some((input) => input.previousOutput.eq(cell.outPoint))) continue;
      tx.addInput(cell);
      return match.script;
    }
    throw new Error(
      `No spendable cell found for the ${role} address (prefix ${expectedLockHashPrefix}); ` +
        "fund it with at least one cell on testnet before this action.",
    );
  }

  /**
   * Shared tail end of renew/reclaim/claim. Tranfr's lock has no witness of
   * its own to sign: authorization is the presence of an input locked to the
   * expected role (added above) even when the transaction already balances,
   * so the on-chain check always has one to find. `completeFeeChangeToLock`
   * then pays the fee from `signer` (any of its addresses, and any shortfall
   * besides) and returns the change to that same role address, not the
   * signer's recommended one: the authorizing cell was just spent, and the
   * change cell replaces it, so the role can authorize its next spend too
   * even when it's held by a non-recommended address. `signTransaction` signs.
   */
  private async finalizeSpend(
    tx: ccc.Transaction,
    signer: ccc.Signer,
    feeRate: ccc.NumLike | undefined,
    expectedLockHashPrefix: ccc.Hex,
    role: "owner" | "recipient",
  ): Promise<ccc.Transaction> {
    const roleLock = await this.addRoleAuthorizingInput(tx, signer, expectedLockHashPrefix, role);
    await tx.completeFeeChangeToLock(signer, roleLock, feeRate ?? DEFAULT_FEE_RATE);
    return signer.signTransaction(tx);
  }

  /**
   * Owner-mode spend of the existing cell into a new output with a freshly
   * computed deadline (and optionally a new recipient). This is both
   * "heartbeat" and "policy update" — the owner path is unconditional, so
   * there is no separate on-chain renewal transaction type.
   */
  public async renewTranfr(params: RenewTranfrParams): Promise<ccc.Transaction> {
    const { cell, ownerSigner, newDurationEpochs, newRecipientLock, feeRate, allowEarlierDeadline } = params;
    this.assertTranfrCell(cell);
    const currentArgs = decodeArgs(cell.cellOutput.lock.args);
    const hasValidDeadline = isValidDeadlineSince(currentArgs.deadlineSince);
    const currentDeadline = ccc.Epoch.fromNum(currentArgs.deadlineSince & SINCE_EPOCH_VALUE_MASK).normalizeBase();

    if (newDurationEpochs !== undefined) validateDurationEpochs(newDurationEpochs, "newDurationEpochs");

    // The 90-day (DEFAULT_DURATION_EPOCHS) minimum applies only when the
    // caller leaves the duration to be computed from the cell's own period
    // (defaultRenewalEpochs clamps it there); an explicit newDurationEpochs
    // is the caller's deliberate choice and is only checked for being a
    // valid positive, in-range duration above.
    const durationEpochs =
      newDurationEpochs ?? (hasValidDeadline ? await this.defaultRenewalEpochs(cell, currentDeadline) : DEFAULT_DURATION_EPOCHS);

    const tipEpoch = await this.getTipEpoch();
    const deadlineEpoch = tipEpoch.add({ integer: durationEpochs, numerator: 0n, denominator: 1n });
    validateDeadlineEpoch(deadlineEpoch, "renewTranfr deadline");
    if (hasValidDeadline && deadlineEpoch.lt(currentDeadline) && !allowEarlierDeadline) {
      throw new Error(
        `Renewing for ${durationEpochs} epochs would move the deadline earlier ` +
          `(from epoch ${currentDeadline.integer} to ${deadlineEpoch.integer}); ` +
          "pass a longer newDurationEpochs, or set allowEarlierDeadline to shorten it deliberately",
      );
    }
    const deadlineSince = packSince(
      EPOCH_FRACTION_FLAG,
      BigInt(deadlineEpoch.integer),
      BigInt(deadlineEpoch.numerator),
      BigInt(deadlineEpoch.denominator),
    );

    if (newRecipientLock) await assertSafeRoleLock(this.client, newRecipientLock, "recipient", params.allowUnsafeLock);
    const recipientLockHashPrefix = newRecipientLock
      ? lockHashPrefix(newRecipientLock)
      : currentArgs.recipientLockHashPrefix;

    const newArgs = encodeArgs({
      ownerLockHashPrefix: currentArgs.ownerLockHashPrefix,
      recipientLockHashPrefix,
      deadlineSince,
    });

    const tx = ccc.Transaction.from({
      inputs: [{ previousOutput: cell.outPoint, cellOutput: cell.cellOutput, outputData: cell.outputData }],
      outputs: [{ lock: this.getScript(newArgs), type: cell.cellOutput.type, capacity: cell.cellOutput.capacity }],
      outputsData: [cell.outputData],
    });
    this.addSpendCellDeps(tx, cell, params.cellDeps);

    return this.finalizeSpend(tx, ownerSigner, feeRate, currentArgs.ownerLockHashPrefix, "owner");
  }

  /**
   * Owner-mode spend of the cell to an arbitrary destination lock, with no
   * `since` requirement — the owner can reclaim at any time, even after the
   * recovery deadline has technically passed.
   */
  public async buildOwnerReclaim(params: ReclaimTranfrParams): Promise<ccc.Transaction> {
    const { cell, ownerSigner, feeRate } = params;
    this.assertTranfrCell(cell);
    const args = decodeArgs(cell.cellOutput.lock.args);
    const toLock = params.toLock
      ? ccc.Script.from(params.toLock)
      : (await ownerSigner.getRecommendedAddressObj()).script;

    const tx = ccc.Transaction.from({
      inputs: [{ previousOutput: cell.outPoint, cellOutput: cell.cellOutput, outputData: cell.outputData }],
      outputs: [{ lock: toLock, type: cell.cellOutput.type, capacity: cell.cellOutput.capacity }],
      outputsData: [cell.outputData],
    });
    this.addSpendCellDeps(tx, cell, params.cellDeps);

    return this.finalizeSpend(tx, ownerSigner, feeRate, args.ownerLockHashPrefix, "owner");
  }

  /**
   * Recipient-mode spend of the cell to an arbitrary destination lock, with
   * the input's `since` set to the cell's own embedded deadline. Calls
   * `isRecoveryEligible` first and throws client-side rather than
   * constructing a transaction consensus would reject anyway.
   */
  public async buildRecoveryClaim(params: ClaimTranfrParams): Promise<ccc.Transaction> {
    const { cell, recipientSigner, feeRate } = params;
    this.assertTranfrCell(cell);
    const args = decodeArgs(cell.cellOutput.lock.args);

    if (!(await this.isRecoveryEligible(args.deadlineSince))) {
      throw new Error("Recovery is not yet eligible: the embedded deadline has not passed");
    }

    const toLock = params.toLock
      ? ccc.Script.from(params.toLock)
      : (await recipientSigner.getRecommendedAddressObj()).script;

    // Plain CKB cell (no type script): the recipient takes everything, as before.
    if (!cell.cellOutput.type) {
      const tx = ccc.Transaction.from({
        inputs: [
          {
            previousOutput: cell.outPoint,
            cellOutput: cell.cellOutput,
            outputData: cell.outputData,
            since: args.deadlineSince,
          },
        ],
        outputs: [{ lock: toLock, type: cell.cellOutput.type, capacity: cell.cellOutput.capacity }],
        outputsData: [cell.outputData],
      });
      this.addSpendCellDeps(tx, cell, params.cellDeps);
      return this.finalizeSpend(tx, recipientSigner, feeRate, args.recipientLockHashPrefix, "recipient");
    }

    // Typed cell (e.g. a UDT): the lock requires the cell's whole capacity to
    // be refunded to the owner (docs/spec.md §5). The recipient keeps the
    // tokens in a new cell they fund from their own capacity; the owner is
    // paid the cell's capacity back as plain CKB. Only a 20-byte prefix of
    // the owner's lock hash is on chain, so the caller must supply the
    // matching owner lock.
    if (!params.ownerLock) {
      throw new Error(
        "Claiming a typed Tranfr cell refunds its capacity to the owner, so buildRecoveryClaim needs the owner's " +
          "lock; pass `ownerLock` (the owner's address script). Only its hash prefix is stored on chain, so it " +
          "can't be derived here.",
      );
    }
    const ownerLock = ccc.Script.from(params.ownerLock);
    if (lockHashPrefix(ownerLock) !== args.ownerLockHashPrefix) {
      throw new Error(
        `The ownerLock provided (prefix ${lockHashPrefix(ownerLock)}) does not match the cell's ` +
          `owner_lock_hash_prefix (${args.ownerLockHashPrefix}); it cannot receive the required capacity refund`,
      );
    }

    // The recipient's token cell: same type and data, locked to the recipient,
    // sized to its own minimum capacity (funded below from the recipient).
    const tokenOutput = ccc.CellOutput.from({ lock: toLock, type: cell.cellOutput.type });
    tokenOutput.capacity = ccc.fixedPointFrom(tokenOutput.occupiedSize + ccc.bytesFrom(cell.outputData).length);

    const tx = ccc.Transaction.from({
      inputs: [
        {
          previousOutput: cell.outPoint,
          cellOutput: cell.cellOutput,
          outputData: cell.outputData,
          since: args.deadlineSince,
        },
      ],
      outputs: [
        // Owner refund: the cell's whole capacity, returned as plain CKB.
        { lock: ownerLock, capacity: cell.cellOutput.capacity },
        tokenOutput,
      ],
      outputsData: ["0x", cell.outputData],
    });
    this.addSpendCellDeps(tx, cell, params.cellDeps);

    const signed = await this.finalizeSpend(tx, recipientSigner, feeRate, args.recipientLockHashPrefix, "recipient");
    assertRefundAnchor(signed, cell, args.ownerLockHashPrefix);
    return signed;
  }
}

/**
 * The lock reads a typed claim's owner refund from the output at the same
 * index as this cell's first input (docs/spec.md §5.1). The builder puts the
 * cell at input 0 and the refund at output 0; fee completion only appends,
 * but a signer is free to reorder, and a reordered claim would be rejected on
 * chain with ERR_INSUFFICIENT_OWNER_REFUND. Check the pairing after signing
 * and fail here, with the reason, instead.
 */
function assertRefundAnchor(tx: ccc.Transaction, cell: ccc.Cell, ownerLockHashPrefix: ccc.Hex): void {
  if (!tx.inputs[0]?.previousOutput.eq(cell.outPoint)) {
    throw new Error(
      "buildRecoveryClaim: after fee completion and signing, input 0 is no longer the Tranfr cell. A typed claim's " +
        "owner refund is checked at the output with the same index as the cell's input, so inputs must not be " +
        "reordered (docs/spec.md §5.1).",
    );
  }
  const refund = tx.outputs[0];
  if (
    !refund ||
    lockHashPrefix(refund.lock) !== ownerLockHashPrefix ||
    refund.type !== undefined ||
    refund.capacity < cell.cellOutput.capacity
  ) {
    throw new Error(
      "buildRecoveryClaim: after fee completion and signing, output 0 is no longer the owner refund (plain CKB " +
        `locked to the owner prefix ${ownerLockHashPrefix}, at least ${cell.cellOutput.capacity} shannons). The ` +
        "lock checks the refund at the Tranfr cell's input index, 0, so outputs must not be reordered " +
        "(docs/spec.md §5.1).",
    );
  }
}
