import test from "node:test";
import assert from "node:assert/strict";
import * as ccc from "@ckb-ccc/core";
import {
  TranfrClient,
  TRANFR_TESTNET_CONFIG,
  DEFAULT_DURATION_EPOCHS,
  decodeArgs,
  lockHashPrefix,
  packSince,
  EPOCH_FRACTION_FLAG,
} from "../src/index.js";

// Private key 1 (scalar value 1): a minimal, deterministic valid secp256k1 key for tests.
const OWNER_PRIVATE_KEY: ccc.Hex = `0x${"00".repeat(31)}01`;
const RECIPIENT_PRIVATE_KEY: ccc.Hex = `0x${"00".repeat(31)}02`;

/**
 * A `ccc.ClientPublicTestnet` subclass that answers entirely from an
 * in-memory cell set and a fixed tip/commit epoch, so builder tests — which
 * now always add an authorizing input via `completeInputsAddOne` and pay the
 * fee via `completeFeeBy` — can run offline and deterministically. Only the
 * network-leaf methods are overridden; the collection/fee/signing machinery
 * above them is the real inherited CCC code.
 */
class TestClient extends ccc.ClientPublicTestnet {
  constructor(
    private readonly tipEpoch: ccc.EpochLike,
    private readonly liveCells: ccc.Cell[] = [],
    // Epoch of the block that committed every transaction; unset = not found on chain.
    private readonly commitEpoch?: ccc.EpochLike,
  ) {
    super();
  }

  getTipHeader = async () => ({ epoch: ccc.Epoch.from(this.tipEpoch) }) as unknown as ccc.ClientBlockHeader;

  async getTransaction() {
    return this.commitEpoch === undefined
      ? undefined
      : ({ blockHash: `0x${"cc".repeat(32)}` } as unknown as ccc.ClientTransactionResponse);
  }

  async getHeaderByHash() {
    return this.commitEpoch === undefined ? undefined : ({ epoch: ccc.Epoch.from(this.commitEpoch) } as unknown as ccc.ClientBlockHeader);
  }

  // `liveCells` models the live cell set: anything absent is unknown or already spent.
  getCellLiveNoCache = async (outPointLike: ccc.OutPointLike) => {
    const outPoint = ccc.OutPoint.from(outPointLike);
    return this.liveCells.find((c) => c.outPoint.txHash === outPoint.txHash && c.outPoint.index === outPoint.index);
  };

  findCellsPagedNoCache = async (
    keyLike: ccc.ClientIndexerSearchKeyLike,
  ): Promise<ccc.ClientFindCellsResponse> => {
    const key = ccc.ClientIndexerSearchKey.from(keyLike);
    const cells = key.scriptType === "lock" ? this.liveCells.filter((c) => c.cellOutput.lock.eq(key.script)) : [];
    return { lastCursor: "", cells };
  };

  getFeeRateStatistics = async () => ({ mean: 1000n, median: 1000n });

  async getCell(): Promise<ccc.Cell | undefined> {
    throw new Error("status must not use getCell: it also returns spent cells");
  }
}

function testClient(tipEpoch: ccc.EpochLike, liveCells?: ccc.Cell[], commitEpoch?: ccc.EpochLike): ccc.Client {
  return new TestClient(tipEpoch, liveCells, commitEpoch) as unknown as ccc.Client;
}

async function secp256k1LockOf(privateKey: ccc.Hex, client: ccc.Client): Promise<ccc.Script> {
  return (await new ccc.SignerCkbPrivateKey(client, privateKey).getAddressObjSecp256k1()).script;
}

/** A plain CKB cell locked to `lock` — a wallet cell the signer can use to authorize a spend and fund its fee. */
function walletCell(lock: ccc.ScriptLike, capacity = 500_00000000n, seed = 0xfd): ccc.Cell {
  return ccc.Cell.from({
    outPoint: { txHash: `0x${seed.toString(16).padStart(2, "0").repeat(32)}`, index: 0 },
    cellOutput: { capacity, lock },
    outputData: "0x",
  });
}

function dummyLockHashPrefix(byte: number): ccc.Hex {
  return `0x${byte.toString(16).padStart(2, "0").repeat(20)}` as ccc.Hex;
}

/** The first input in `tx` whose lock isn't the Tranfr cell's own lock — i.e. the authorizing wallet input. */
function authorizingInput(tx: ccc.Transaction, tranfrLock: ccc.ScriptLike): ccc.CellOutput | undefined {
  const tranfrLockScript = ccc.Script.from(tranfrLock);
  return tx.inputs.find((i) => i.cellOutput && !i.cellOutput.lock.eq(tranfrLockScript))?.cellOutput;
}

/**
 * A signer standing in for a wallet that manages more than one address: it
 * signs with `privateKey` as usual, but `getAddressObjs` reports `decoyScript`
 * first, so a builder that naively took the first/any address instead of the
 * one actually matching the policy's role would authorize with the wrong one.
 */
class MultiAddressSigner extends ccc.SignerCkbPrivateKey {
  constructor(
    client: ccc.Client,
    privateKey: ccc.HexLike,
    private readonly decoyScript: ccc.Script,
  ) {
    super(client, privateKey);
  }

  async getAddressObjs(): Promise<ccc.Address[]> {
    const own = await super.getAddressObjs();
    return [ccc.Address.fromScript(this.decoyScript, this.client), ...own];
  }
}

test("isRecoveryEligible returns false before the deadline and true at/after it", async () => {
  const deadline = packSince(EPOCH_FRACTION_FLAG, 540n, 0n, 1n);

  const beforeClient = new TranfrClient({ client: testClient([539n, 0n, 1n]) });
  assert.equal(await beforeClient.isRecoveryEligible(deadline), false);

  const atClient = new TranfrClient({ client: testClient([540n, 0n, 1n]) });
  assert.equal(await atClient.isRecoveryEligible(deadline), true);

  const afterClient = new TranfrClient({ client: testClient([541n, 0n, 1n]) });
  assert.equal(await afterClient.isRecoveryEligible(deadline), true);
});

function buildTranfrCell(
  args: { ownerLockHashPrefix: ccc.Hex; recipientLockHashPrefix: ccc.Hex; deadlineSince: bigint },
  capacity = 200_00000000n,
  extra: { type?: ccc.ScriptLike; outputData?: ccc.HexLike } = {},
) {
  const client = new TranfrClient();
  const encodedArgs = ccc.hexFrom(
    ccc.bytesConcat(
      ccc.bytesFrom(args.ownerLockHashPrefix),
      ccc.bytesFrom(args.recipientLockHashPrefix),
      (() => {
        const buf = new Uint8Array(8);
        new DataView(buf.buffer).setBigUint64(0, args.deadlineSince, true);
        return buf;
      })(),
    ),
  );
  const lock = client.getScript(encodedArgs);
  const outPoint = ccc.OutPoint.from({ txHash: `0x${"ab".repeat(32)}`, index: 0 });
  const cell = ccc.Cell.from({
    outPoint,
    cellOutput: { capacity, lock, type: extra.type },
    outputData: extra.outputData ?? "0x",
  });
  return cell;
}

test("getTranfrStatus decodes args and reports claimability/epochsRemaining correctly", async () => {
  const ownerLockHashPrefix = dummyLockHashPrefix(0x11);
  const recipientLockHashPrefix = dummyLockHashPrefix(0x22);
  const deadlineSince = packSince(EPOCH_FRACTION_FLAG, 600n, 0n, 1n);
  const cell = buildTranfrCell({ ownerLockHashPrefix, recipientLockHashPrefix, deadlineSince });

  const cells = [cell];

  const beforeDeadline = new TranfrClient({ client: testClient([590n, 0n, 1n], cells) });
  const statusBefore = await beforeDeadline.getTranfrStatus(cell.outPoint);
  assert.equal(statusBefore.ownerLockHashPrefix, ownerLockHashPrefix);
  assert.equal(statusBefore.recipientLockHashPrefix, recipientLockHashPrefix);
  assert.equal(statusBefore.deadlineSince, deadlineSince);
  assert.equal(statusBefore.isClaimable, false);
  assert.equal(statusBefore.epochsRemaining, 10n);

  const afterDeadline = new TranfrClient({ client: testClient([600n, 0n, 1n], cells) });
  const statusAfter = await afterDeadline.getTranfrStatus(cell.outPoint);
  assert.equal(statusAfter.isClaimable, true);
  assert.equal(statusAfter.epochsRemaining, 0n);
});

test("getTranfrStatus throws when the cell is not live (missing or already spent)", async () => {
  const client = new TranfrClient({ client: testClient([0n, 0n, 1n]) });
  await assert.rejects(
    () => client.getTranfrStatus({ txHash: `0x${"00".repeat(32)}`, index: 0 }),
    /not found or already spent/,
  );
});

test("getTranfrStatus rejects a live cell whose lock isn't the configured Tranfr deployment", async () => {
  const notTranfr = ccc.Cell.from({
    outPoint: { txHash: `0x${"ab".repeat(32)}`, index: 0 },
    cellOutput: {
      capacity: 100_00000000n,
      // Same length as a real Tranfr args (48 bytes) so a missing check would
      // happily decode this as if it were one; only codeHash differs.
      lock: { codeHash: `0x${"11".repeat(32)}`, hashType: "type", args: `0x${"00".repeat(48)}` },
    },
    outputData: "0x",
  });
  const client = new TranfrClient({ client: testClient([0n, 0n, 1n], [notTranfr]) });
  await assert.rejects(() => client.getTranfrStatus(notTranfr.outPoint), /not a Tranfr cell/);
});

test("getTranfrStatus rejects a live cell with the right codeHash but wrong hashType", async () => {
  const wrongHashType = ccc.Cell.from({
    outPoint: { txHash: `0x${"ac".repeat(32)}`, index: 0 },
    cellOutput: {
      capacity: 100_00000000n,
      lock: { codeHash: TRANFR_TESTNET_CONFIG.codeHash, hashType: "data1", args: `0x${"00".repeat(48)}` },
    },
    outputData: "0x",
  });
  const client = new TranfrClient({ client: testClient([0n, 0n, 1n], [wrongHashType]) });
  await assert.rejects(() => client.getTranfrStatus(wrongHashType.outPoint), /not a Tranfr cell/);
});

test("createTranfr builds an output encoding currentEpoch + durationEpochs as the deadline", async () => {
  const rpcClient = testClient([100n, 0n, 1n]);
  const client = new TranfrClient({ client: rpcClient });
  const ownerLock = await secp256k1LockOf(OWNER_PRIVATE_KEY, rpcClient);
  const recipientLock = await secp256k1LockOf(RECIPIENT_PRIVATE_KEY, rpcClient);

  const tx = await client.createTranfr({
    ownerLock,
    recipientLock,
    capacity: 300_00000000n,
    durationEpochs: 10n,
  });

  assert.equal(tx.outputs.length, 1);
  assert.equal(tx.outputs[0].capacity, 300_00000000n);
  assert.equal(tx.outputs[0].lock.codeHash, TRANFR_TESTNET_CONFIG.codeHash);

  const args = decodeArgs(tx.outputs[0].lock.args);
  assert.equal(args.ownerLockHashPrefix, lockHashPrefix(ownerLock));
  assert.equal(args.recipientLockHashPrefix, lockHashPrefix(recipientLock));
  assert.equal(args.deadlineSince, packSince(EPOCH_FRACTION_FLAG, 110n, 0n, 1n));

  assert.equal(tx.cellDeps.length, 1);
  assert.equal(tx.cellDeps[0].outPoint.txHash, TRANFR_TESTNET_CONFIG.cellDep.outPoint.txHash);
});

test("createTranfr rejects a capacity below the Tranfr cell's minimum", async () => {
  const rpcClient = testClient([100n, 0n, 1n]);
  const client = new TranfrClient({ client: rpcClient });
  const ownerLock = await secp256k1LockOf(OWNER_PRIVATE_KEY, rpcClient);
  const recipientLock = await secp256k1LockOf(RECIPIENT_PRIVATE_KEY, rpcClient);

  await assert.rejects(
    () => client.createTranfr({ ownerLock, recipientLock, capacity: 88_00000000n }),
    /minimum occupied capacity/,
  );
  // One shannon under the 89 CKB minimum also fails; exactly at it succeeds.
  await assert.rejects(
    () => client.createTranfr({ ownerLock, recipientLock, capacity: 89n * 100_000_000n - 1n }),
    /minimum occupied capacity/,
  );
  await client.createTranfr({ ownerLock, recipientLock, capacity: 89n * 100_000_000n });
});

test("createTranfr rejects a zero, negative, or too-large durationEpochs", async () => {
  const rpcClient = testClient([100n, 0n, 1n]);
  const client = new TranfrClient({ client: rpcClient });
  const ownerLock = await secp256k1LockOf(OWNER_PRIVATE_KEY, rpcClient);
  const recipientLock = await secp256k1LockOf(RECIPIENT_PRIVATE_KEY, rpcClient);
  const capacity = 300_00000000n;

  await assert.rejects(
    () => client.createTranfr({ ownerLock, recipientLock, capacity, durationEpochs: 0n }),
    /durationEpochs/,
  );
  await assert.rejects(
    () => client.createTranfr({ ownerLock, recipientLock, capacity, durationEpochs: -1n }),
    /durationEpochs/,
  );
  // Fits the 24-bit epoch field on its own, but the tip epoch (100) pushes
  // the resulting deadline past it.
  await assert.rejects(
    () => client.createTranfr({ ownerLock, recipientLock, capacity, durationEpochs: 0xffffffn }),
    /too large/,
  );
});

test("createTranfr accepts a non-secp256k1 lock for either role (authorization is delegated)", async () => {
  const rpcClient = testClient([100n, 0n, 1n]);
  const client = new TranfrClient({ client: rpcClient });
  const ownerLock = await secp256k1LockOf(OWNER_PRIVATE_KEY, rpcClient);
  const oddRecipientLock = ccc.Script.from({ codeHash: `0x${"11".repeat(32)}`, hashType: "type", args: `0x${"aa".repeat(20)}` });

  // Must not throw: any lock that isn't recognizably anyone-can-spend is valid as owner or recipient.
  const tx = await client.createTranfr({ ownerLock, recipientLock: oddRecipientLock, capacity: 300_00000000n });
  const args = decodeArgs(tx.outputs[0].lock.args);
  assert.equal(args.recipientLockHashPrefix, lockHashPrefix(oddRecipientLock));
});

/** Locks anyone can put in a transaction as an input, so they'd hand a role to everyone. */
async function anyoneCanSpendLocks(rpcClient: ccc.Client): Promise<[string, ccc.Script][]> {
  const blake160 = `0x${"aa".repeat(20)}`;
  const known = async (script: ccc.KnownScript, args: string) => {
    const info = await rpcClient.getKnownScript(script);
    return ccc.Script.from({ codeHash: info.codeHash, hashType: info.hashType, args });
  };
  return [
    ["always-success", await known(ccc.KnownScript.AlwaysSuccess, "0x")],
    ["anyone-can-pay", await known(ccc.KnownScript.AnyoneCanPay, blake160)],
    // Omnilock args: 21-byte auth (flag 0x00 + blake160), then the omni-lock flags byte; 0x02 = ACP mode.
    ["Omnilock anyone-can-pay", await known(ccc.KnownScript.OmniLock, `0x00${"aa".repeat(20)}020000`)],
  ];
}

test("createTranfr refuses an anyone-can-spend lock for either role unless allowUnsafeLock is set", async () => {
  const rpcClient = testClient([100n, 0n, 1n]);
  const client = new TranfrClient({ client: rpcClient });
  const safeLock = await secp256k1LockOf(OWNER_PRIVATE_KEY, rpcClient);

  for (const [name, unsafe] of await anyoneCanSpendLocks(rpcClient)) {
    await assert.rejects(
      () => client.createTranfr({ ownerLock: safeLock, recipientLock: unsafe, capacity: 300_00000000n }),
      /can't safely hold the recipient role/,
      `${name} recipient must be refused`,
    );
    await assert.rejects(
      () => client.createTranfr({ ownerLock: unsafe, recipientLock: safeLock, capacity: 300_00000000n }),
      /can't safely hold the owner role/,
      `${name} owner must be refused`,
    );

    const warnings: unknown[][] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => warnings.push(args);
    try {
      await client.createTranfr({ ownerLock: safeLock, recipientLock: unsafe, capacity: 300_00000000n, allowUnsafeLock: true });
    } finally {
      console.warn = originalWarn;
    }
    assert.ok(warnings.length > 0, `${name}: allowUnsafeLock must still warn`);
  }
});

test("an Omnilock address without the anyone-can-pay flag is accepted as a role", async () => {
  const rpcClient = testClient([100n, 0n, 1n]);
  const client = new TranfrClient({ client: rpcClient });
  const omni = await rpcClient.getKnownScript(ccc.KnownScript.OmniLock);
  // What CCC's MetaMask signer produces: auth flag 0x12 (Ethereum), 20-byte address, omni-lock flags 0x00.
  const metamaskLike = ccc.Script.from({ codeHash: omni.codeHash, hashType: omni.hashType, args: `0x12${"bb".repeat(20)}00` });
  const ownerLock = await secp256k1LockOf(OWNER_PRIVATE_KEY, rpcClient);
  await client.createTranfr({ ownerLock, recipientLock: metamaskLike, capacity: 300_00000000n });
  await client.createTranfr({ ownerLock: metamaskLike, recipientLock: ownerLock, capacity: 300_00000000n });
});

test("renewTranfr recreates the cell with a new deadline, unchanged capacity, and an owner-authorizing input", async () => {
  const ownerScript = await secp256k1LockOf(OWNER_PRIVATE_KEY, new ccc.ClientPublicTestnet());
  const recipientLockHashPrefix = dummyLockHashPrefix(0x22);
  const oldDeadline = packSince(EPOCH_FRACTION_FLAG, 100n, 0n, 1n);

  const cell = buildTranfrCell({
    ownerLockHashPrefix: lockHashPrefix(ownerScript),
    recipientLockHashPrefix,
    deadlineSince: oldDeadline,
  });

  const rpcClient = new TestClient([200n, 0n, 1n], [walletCell(ownerScript)], [50n, 0n, 1n]) as unknown as ccc.Client;
  const ownerSigner = new ccc.SignerCkbPrivateKey(rpcClient, OWNER_PRIVATE_KEY);
  const client = new TranfrClient({ client: rpcClient });

  const tx = await client.renewTranfr({ cell, ownerSigner, newDurationEpochs: 10n });

  const newArgs = decodeArgs(tx.outputs[0].lock.args);
  assert.equal(newArgs.ownerLockHashPrefix, lockHashPrefix(ownerScript));
  assert.equal(newArgs.recipientLockHashPrefix, recipientLockHashPrefix);
  assert.equal(newArgs.deadlineSince, packSince(EPOCH_FRACTION_FLAG, 210n, 0n, 1n));
  assert.equal(tx.outputs[0].capacity, cell.cellOutput.capacity, "the renewed cell keeps its full capacity");

  const authInput = authorizingInput(tx, cell.cellOutput.lock);
  assert.ok(authInput?.lock.eq(ownerScript), "an owner-locked input must authorize the renewal");
});

test("renewTranfr can change the recipient", async () => {
  const genericClient = new ccc.ClientPublicTestnet();
  const ownerScript = await secp256k1LockOf(OWNER_PRIVATE_KEY, genericClient);
  const oldRecipientLockHashPrefix = dummyLockHashPrefix(0x22);
  const newRecipientLock = await secp256k1LockOf(RECIPIENT_PRIVATE_KEY, genericClient);
  const oldDeadline = packSince(EPOCH_FRACTION_FLAG, 100n, 0n, 1n);

  const cell = buildTranfrCell({
    ownerLockHashPrefix: lockHashPrefix(ownerScript),
    recipientLockHashPrefix: oldRecipientLockHashPrefix,
    deadlineSince: oldDeadline,
  });

  const rpcClient = new TestClient([200n, 0n, 1n], [walletCell(ownerScript)], [50n, 0n, 1n]) as unknown as ccc.Client;
  const ownerSigner = new ccc.SignerCkbPrivateKey(rpcClient, OWNER_PRIVATE_KEY);
  const client = new TranfrClient({ client: rpcClient });

  const tx = await client.renewTranfr({ cell, ownerSigner, newRecipientLock });

  const newArgs = decodeArgs(tx.outputs[0].lock.args);
  assert.equal(newArgs.recipientLockHashPrefix, lockHashPrefix(newRecipientLock));
  assert.notEqual(newArgs.recipientLockHashPrefix, oldRecipientLockHashPrefix);
});

/** True when some input of `tx` is locked to exactly `lock` — what the on-chain role check needs. */
function hasInputLockedTo(tx: ccc.Transaction, lock: ccc.Script): boolean {
  return tx.inputs.some((input) => input.cellOutput?.lock.eq(lock));
}

// Both of the signer's addresses hold a spendable cell, and the one that
// does NOT match the policy's role is reported first. Selecting "any input
// the signer can spend" (CCC's completeInputsAddOne over every address) picks
// that one, which the lock then rejects; these fail against that behavior.
test("renewTranfr with a two-address signer adds an input locked to the owner, not the first address's cell", async () => {
  const genericClient = new ccc.ClientPublicTestnet();
  const ownerScript = await secp256k1LockOf(OWNER_PRIVATE_KEY, genericClient);
  const otherScript = await secp256k1LockOf(RECIPIENT_PRIVATE_KEY, genericClient);
  const cell = buildTranfrCell({
    ownerLockHashPrefix: lockHashPrefix(ownerScript),
    recipientLockHashPrefix: lockHashPrefix(otherScript),
    deadlineSince: packSince(EPOCH_FRACTION_FLAG, 100n, 0n, 1n),
  });

  const rpcClient = new TestClient(
    [200n, 0n, 1n],
    [walletCell(otherScript, 500_00000000n, 0xa1), walletCell(ownerScript, 500_00000000n, 0xa2)],
    [50n, 0n, 1n],
  ) as unknown as ccc.Client;
  // Controls both addresses (it holds the recipient's address too), reports the recipient's first.
  const ownerSigner = new MultiAddressSigner(rpcClient, OWNER_PRIVATE_KEY, otherScript);
  assert.ok((await ownerSigner.getAddressObjs())[0].script.eq(otherScript), "decoy must be reported first");
  const client = new TranfrClient({ client: rpcClient });

  const tx = await client.renewTranfr({ cell, ownerSigner, newDurationEpochs: 10n });

  assert.ok(hasInputLockedTo(tx, ownerScript), "the renewal must carry an input locked to the policy's owner");
});

test("buildRecoveryClaim with a two-address signer adds an input locked to the recipient, not the first address's cell", async () => {
  const genericClient = new ccc.ClientPublicTestnet();
  const ownerScript = await secp256k1LockOf(OWNER_PRIVATE_KEY, genericClient);
  const recipientScript = await secp256k1LockOf(RECIPIENT_PRIVATE_KEY, genericClient);
  const cell = buildTranfrCell({
    ownerLockHashPrefix: lockHashPrefix(ownerScript),
    recipientLockHashPrefix: lockHashPrefix(recipientScript),
    deadlineSince: packSince(EPOCH_FRACTION_FLAG, 540n, 0n, 1n),
  });

  const rpcClient = new TestClient([540n, 0n, 1n], [
    walletCell(ownerScript, 500_00000000n, 0xb1),
    walletCell(recipientScript, 500_00000000n, 0xb2),
  ]) as unknown as ccc.Client;
  // Controls both addresses, reports the owner's first: an owner-locked input
  // would satisfy the owner path's check, not the recipient's.
  const recipientSigner = new MultiAddressSigner(rpcClient, RECIPIENT_PRIVATE_KEY, ownerScript);
  assert.ok((await recipientSigner.getAddressObjs())[0].script.eq(ownerScript), "decoy must be reported first");
  const client = new TranfrClient({ client: rpcClient });

  const tx = await client.buildRecoveryClaim({ cell, recipientSigner });

  assert.ok(hasInputLockedTo(tx, recipientScript), "the claim must carry an input locked to the policy's recipient");
});

test("renewTranfr rejects an owner signer whose addresses don't include the policy's owner lock", async () => {
  const genericClient = new ccc.ClientPublicTestnet();
  const ownerScript = await secp256k1LockOf(OWNER_PRIVATE_KEY, genericClient);
  const otherScript = await secp256k1LockOf(RECIPIENT_PRIVATE_KEY, genericClient);
  const cell = buildTranfrCell({
    ownerLockHashPrefix: lockHashPrefix(ownerScript),
    recipientLockHashPrefix: dummyLockHashPrefix(0x22),
    deadlineSince: packSince(EPOCH_FRACTION_FLAG, 100n, 0n, 1n),
  });

  // The signer's key derives a different address than the one recorded as owner.
  const rpcClient = new TestClient([200n, 0n, 1n], [walletCell(otherScript)], [50n, 0n, 1n]) as unknown as ccc.Client;
  const ownerSigner = new ccc.SignerCkbPrivateKey(rpcClient, RECIPIENT_PRIVATE_KEY);
  const client = new TranfrClient({ client: rpcClient });

  await assert.rejects(
    () => client.renewTranfr({ cell, ownerSigner, newDurationEpochs: 10n }),
    /no address matching this policy's owner lock/,
  );
});

test("buildOwnerReclaim produces a tx authorized by an owner-locked input", async () => {
  const ownerScript = await secp256k1LockOf(OWNER_PRIVATE_KEY, new ccc.ClientPublicTestnet());
  const cell = buildTranfrCell({
    ownerLockHashPrefix: lockHashPrefix(ownerScript),
    recipientLockHashPrefix: dummyLockHashPrefix(0x22),
    deadlineSince: packSince(EPOCH_FRACTION_FLAG, 540n, 0n, 1n),
  });
  const toLock = ccc.Script.from({ codeHash: `0x${"33".repeat(32)}`, hashType: "type", args: "0x" });
  const rpcClient = new TestClient([0n, 0n, 1n], [walletCell(ownerScript)]) as unknown as ccc.Client;
  const ownerSigner = new ccc.SignerCkbPrivateKey(rpcClient, OWNER_PRIVATE_KEY);
  const client = new TranfrClient({ client: rpcClient });

  const tx = await client.buildOwnerReclaim({ cell, ownerSigner, toLock });

  assert.equal(tx.inputs[0].since, 0n);
  assert.ok(tx.outputs[0].lock.eq(toLock));
  assert.equal(tx.outputs[0].capacity, cell.cellOutput.capacity, "the full cell capacity is reclaimed");

  const authInput = authorizingInput(tx, cell.cellOutput.lock);
  assert.ok(authInput?.lock.eq(ownerScript), "an owner-locked input must authorize the reclaim");
});

test("buildOwnerReclaim still works after the recovery deadline has passed", async () => {
  const ownerScript = await secp256k1LockOf(OWNER_PRIVATE_KEY, new ccc.ClientPublicTestnet());
  const cell = buildTranfrCell({
    ownerLockHashPrefix: lockHashPrefix(ownerScript),
    recipientLockHashPrefix: dummyLockHashPrefix(0x22),
    deadlineSince: packSince(EPOCH_FRACTION_FLAG, 10n, 0n, 1n),
  });
  const rpcClient = new TestClient([999n, 0n, 1n], [walletCell(ownerScript)]) as unknown as ccc.Client;
  const ownerSigner = new ccc.SignerCkbPrivateKey(rpcClient, OWNER_PRIVATE_KEY);
  const client = new TranfrClient({ client: rpcClient });

  const tx = await client.buildOwnerReclaim({ cell, ownerSigner });

  assert.equal(tx.inputs[0].since, 0n);
  assert.ok(tx.outputs[0].lock.eq(ownerScript), "defaults to the owner's own recommended lock");
  const authInput = authorizingInput(tx, cell.cellOutput.lock);
  assert.ok(authInput?.lock.eq(ownerScript));
});

test("buildRecoveryClaim throws client-side when the deadline has not passed", async () => {
  const cell = buildTranfrCell({
    ownerLockHashPrefix: dummyLockHashPrefix(0x11),
    recipientLockHashPrefix: dummyLockHashPrefix(0x22),
    deadlineSince: packSince(EPOCH_FRACTION_FLAG, 540n, 0n, 1n),
  });
  const rpcClient = testClient([539n, 0n, 1n]);
  const client = new TranfrClient({ client: rpcClient });
  const recipientSigner = new ccc.SignerCkbPrivateKey(rpcClient, RECIPIENT_PRIVATE_KEY);

  await assert.rejects(
    () => client.buildRecoveryClaim({ cell, recipientSigner }),
    /not yet eligible/,
  );
});

test("buildRecoveryClaim signs a RECIPIENT-authorized tx with since set to the deadline", async () => {
  const rpcClientForLock = testClient([0n, 0n, 1n]);
  const recipientScript = await secp256k1LockOf(RECIPIENT_PRIVATE_KEY, rpcClientForLock);
  const deadlineSince = packSince(EPOCH_FRACTION_FLAG, 540n, 0n, 1n);
  const cell = buildTranfrCell({
    ownerLockHashPrefix: dummyLockHashPrefix(0x11),
    recipientLockHashPrefix: lockHashPrefix(recipientScript),
    deadlineSince,
  });
  const rpcClient = new TestClient([540n, 0n, 1n], [walletCell(recipientScript)]) as unknown as ccc.Client;
  const client = new TranfrClient({ client: rpcClient });
  const recipientSigner = new ccc.SignerCkbPrivateKey(rpcClient, RECIPIENT_PRIVATE_KEY);

  const tx = await client.buildRecoveryClaim({ cell, recipientSigner });

  assert.equal(tx.inputs[0].since, deadlineSince);
  assert.ok(tx.outputs[0].lock.eq(recipientScript), "defaults to the recipient's own recommended lock");
  assert.equal(tx.outputs[0].capacity, cell.cellOutput.capacity);

  const authInput = authorizingInput(tx, cell.cellOutput.lock);
  assert.ok(authInput?.lock.eq(recipientScript), "a recipient-locked input must authorize the claim");
});

const NON_SECP256K1_LOCK: ccc.ScriptLike = { codeHash: `0x${"11".repeat(32)}`, hashType: "type", args: `0x${"aa".repeat(20)}` };

test("renewTranfr accepts a new recipient lock that isn't secp256k1 (authorization is delegated)", async () => {
  const ownerScript = await secp256k1LockOf(OWNER_PRIVATE_KEY, new ccc.ClientPublicTestnet());
  const cell = buildTranfrCell({
    ownerLockHashPrefix: lockHashPrefix(ownerScript),
    recipientLockHashPrefix: dummyLockHashPrefix(0x22),
    deadlineSince: packSince(EPOCH_FRACTION_FLAG, 100n, 0n, 1n),
  });
  const rpcClient = new TestClient([200n, 0n, 1n], [walletCell(ownerScript)], [50n, 0n, 1n]) as unknown as ccc.Client;
  const ownerSigner = new ccc.SignerCkbPrivateKey(rpcClient, OWNER_PRIVATE_KEY);
  const client = new TranfrClient({ client: rpcClient });

  const tx = await client.renewTranfr({ cell, ownerSigner, newRecipientLock: NON_SECP256K1_LOCK });
  assert.equal(decodeArgs(tx.outputs[0].lock.args).recipientLockHashPrefix, lockHashPrefix(NON_SECP256K1_LOCK));
});

const UDT_TYPE: ccc.ScriptLike = { codeHash: `0x${"77".repeat(32)}`, hashType: "type", args: `0x${"88".repeat(32)}` };
const UDT_AMOUNT: ccc.Hex = `0x${"01".padEnd(32, "0")}`;
const UDT_CELL_DEP: ccc.CellDepLike = {
  outPoint: { txHash: `0x${"99".repeat(32)}`, index: 0 },
  depType: "code",
};

async function buildTypedCell(rpcClient: ccc.Client) {
  const ownerScript = await secp256k1LockOf(OWNER_PRIVATE_KEY, rpcClient);
  const recipientScript = await secp256k1LockOf(RECIPIENT_PRIVATE_KEY, rpcClient);
  return buildTranfrCell(
    {
      ownerLockHashPrefix: lockHashPrefix(ownerScript),
      recipientLockHashPrefix: lockHashPrefix(recipientScript),
      deadlineSince: packSince(EPOCH_FRACTION_FLAG, 540n, 0n, 1n),
    },
    300_00000000n,
    { type: UDT_TYPE, outputData: UDT_AMOUNT },
  );
}

function assertKeepsTypeAndData(tx: ccc.Transaction) {
  assert.ok(tx.outputs[0].type?.eq(UDT_TYPE), "type script must be preserved");
  assert.equal(tx.outputsData[0], UDT_AMOUNT, "cell data must be preserved");
  assert.ok(
    tx.cellDeps.some((dep) => dep.eq(ccc.CellDep.from(UDT_CELL_DEP))),
    "the type script's cell dep must be included before signing",
  );
}

test("renew and reclaim keep a typed cell's type script and data (owner-mode, single output)", async () => {
  // Owner-mode spends move the whole typed cell as one unit: output[0] keeps
  // its type + data. (The recipient claim splits instead — see below.)
  const genericClient = new ccc.ClientPublicTestnet();
  const ownerScript = await secp256k1LockOf(OWNER_PRIVATE_KEY, genericClient);
  const cell = await buildTypedCell(genericClient);
  const rpcClient = new TestClient([600n, 0n, 1n], [walletCell(ownerScript)], [0n, 0n, 1n]) as unknown as ccc.Client;
  const ownerSigner = new ccc.SignerCkbPrivateKey(rpcClient, OWNER_PRIVATE_KEY);
  const client = new TranfrClient({ client: rpcClient });

  assertKeepsTypeAndData(await client.renewTranfr({ cell, ownerSigner, cellDeps: [UDT_CELL_DEP] }));
  assertKeepsTypeAndData(await client.buildOwnerReclaim({ cell, ownerSigner, cellDeps: [UDT_CELL_DEP] }));
});

test("buildRecoveryClaim on a typed cell refunds the capacity to the owner and gives the recipient the tokens", async () => {
  const rpcClientForLocks = testClient([0n, 0n, 1n]);
  const ownerLock = await secp256k1LockOf(OWNER_PRIVATE_KEY, rpcClientForLocks);
  const recipientScript = await secp256k1LockOf(RECIPIENT_PRIVATE_KEY, rpcClientForLocks);
  const cell = await buildTypedCell(rpcClientForLocks); // 300 CKB, UDT_TYPE, UDT_AMOUNT, owner/recipient as above
  const deadlineSince = decodeArgs(cell.cellOutput.lock.args).deadlineSince;

  // The recipient funds the token cell's own capacity from a plain cell of theirs.
  const fundingCell = walletCell(recipientScript, 500_00000000n);
  const rpcClient = new TestClient([600n, 0n, 1n], [cell, fundingCell]) as unknown as ccc.Client;
  const recipientSigner = new ccc.SignerCkbPrivateKey(rpcClient, RECIPIENT_PRIVATE_KEY);
  const client = new TranfrClient({ client: rpcClient });

  const tx = await client.buildRecoveryClaim({
    cell,
    recipientSigner,
    ownerLock,
    cellDeps: [UDT_CELL_DEP],
  });

  // Output 0: the whole capacity returned to the owner as plain CKB.
  assert.ok(tx.outputs[0].lock.eq(ownerLock), "owner refund output must be locked to the owner");
  assert.equal(tx.outputs[0].type, undefined, "owner refund is plain CKB (no type)");
  assert.equal(tx.outputs[0].capacity, cell.cellOutput.capacity, "owner is refunded the full cell capacity");
  // Output 1: the tokens, to the recipient, type + data preserved.
  assert.ok(tx.outputs[1].type?.eq(UDT_TYPE), "token output keeps the type script");
  assert.equal(tx.outputsData[1], UDT_AMOUNT, "token output keeps the UDT amount data");
  assert.ok(tx.outputs[1].lock.eq(recipientScript), "tokens go to the recipient");
  // The Tranfr input is spent with since = the deadline.
  assert.equal(tx.inputs[0].since, deadlineSince);
  // A recipient-locked input authorizes the claim and funds the token cell.
  const authInput = authorizingInput(tx, cell.cellOutput.lock);
  assert.ok(authInput?.lock.eq(recipientScript), "the recipient's own input must authorize the claim");
  assert.ok(tx.inputs.length >= 2, "the recipient funds the token cell from their own capacity");
  // The type script's cell dep is present (before signing).
  assert.ok(
    tx.cellDeps.some((dep) => dep.eq(ccc.CellDep.from(UDT_CELL_DEP))),
    "the type script's cell dep must be included",
  );
  // The owner refund + typed inputs satisfy the on-chain refund rule.
  const refundToOwner = tx.outputs
    .filter((o) => o.lock.eq(ownerLock))
    .reduce((acc, o) => acc + o.capacity, 0n);
  assert.ok(refundToOwner >= cell.cellOutput.capacity, "owner refund covers the typed input capacity");
});

/** A real key signer whose wallet rearranges the transaction while signing. */
class ReorderingSigner extends ccc.SignerCkbPrivateKey {
  constructor(
    client: ccc.Client,
    key: ccc.Hex,
    private readonly reorder: (tx: ccc.Transaction) => void,
  ) {
    super(client, key);
  }

  async signTransaction(txLike: ccc.TransactionLike): Promise<ccc.Transaction> {
    const tx = await super.signTransaction(txLike);
    this.reorder(tx);
    return tx;
  }
}

test("buildRecoveryClaim on a typed cell refuses a signed transaction whose refund anchor moved", async () => {
  const rpcClientForLocks = testClient([0n, 0n, 1n]);
  const ownerLock = await secp256k1LockOf(OWNER_PRIVATE_KEY, rpcClientForLocks);
  const recipientScript = await secp256k1LockOf(RECIPIENT_PRIVATE_KEY, rpcClientForLocks);
  const cell = await buildTypedCell(rpcClientForLocks);
  const rpcClient = new TestClient([600n, 0n, 1n], [cell, walletCell(recipientScript)]) as unknown as ccc.Client;
  const client = new TranfrClient({ client: rpcClient });
  const claim = (reorder: (tx: ccc.Transaction) => void) =>
    client.buildRecoveryClaim({
      cell,
      recipientSigner: new ReorderingSigner(rpcClient, RECIPIENT_PRIVATE_KEY, reorder),
      ownerLock,
      cellDeps: [UDT_CELL_DEP],
    });

  // Control: a signer that leaves the order alone passes the check.
  const ok = await claim(() => {});
  assert.ok(ok.inputs[0].previousOutput.eq(cell.outPoint));
  assert.ok(ok.outputs[0].lock.eq(ownerLock));

  await assert.rejects(
    () =>
      claim((tx) => {
        tx.outputs.reverse();
        tx.outputsData.reverse();
      }),
    /output 0 is no longer the owner refund/,
  );
  await assert.rejects(() => claim((tx) => tx.inputs.reverse()), /input 0 is no longer the Tranfr cell/);
  // An underpaid refund at the right index is refused too.
  await assert.rejects(
    () =>
      claim((tx) => {
        tx.outputs[0].capacity -= 1n;
      }),
    /output 0 is no longer the owner refund/,
  );
});

test("buildRecoveryClaim on a typed cell requires the owner lock", async () => {
  const rpcClientForLocks = testClient([0n, 0n, 1n]);
  const cell = await buildTypedCell(rpcClientForLocks);
  const recipientScript = await secp256k1LockOf(RECIPIENT_PRIVATE_KEY, rpcClientForLocks);
  const rpcClient = new TestClient([600n, 0n, 1n], [cell, walletCell(recipientScript)]) as unknown as ccc.Client;
  const recipientSigner = new ccc.SignerCkbPrivateKey(rpcClient, RECIPIENT_PRIVATE_KEY);
  const client = new TranfrClient({ client: rpcClient });
  await assert.rejects(
    () => client.buildRecoveryClaim({ cell, recipientSigner, cellDeps: [UDT_CELL_DEP] }),
    /needs the owner's/,
  );
});

test("buildRecoveryClaim rejects an owner lock that doesn't match the cell's owner_lock_hash_prefix", async () => {
  const rpcClientForLocks = testClient([0n, 0n, 1n]);
  const cell = await buildTypedCell(rpcClientForLocks);
  const recipientScript = await secp256k1LockOf(RECIPIENT_PRIVATE_KEY, rpcClientForLocks);
  const wrongOwner = recipientScript; // the recipient, not the owner
  const rpcClient = new TestClient([600n, 0n, 1n], [cell, walletCell(recipientScript)]) as unknown as ccc.Client;
  const recipientSigner = new ccc.SignerCkbPrivateKey(rpcClient, RECIPIENT_PRIVATE_KEY);
  const client = new TranfrClient({ client: rpcClient });
  await assert.rejects(
    () =>
      client.buildRecoveryClaim({
        cell,
        recipientSigner,
        ownerLock: wrongOwner,
        cellDeps: [UDT_CELL_DEP],
      }),
    /does not match the cell's owner_lock_hash_prefix/,
  );
});

test("spending a typed cell without its cell deps is refused before signing", async () => {
  const rpcClient = testClient([600n, 0n, 1n], undefined, [0n, 0n, 1n]);
  const cell = await buildTypedCell(rpcClient);
  const ownerLock = await secp256k1LockOf(OWNER_PRIVATE_KEY, rpcClient);
  const ownerSigner = new ccc.SignerCkbPrivateKey(rpcClient, OWNER_PRIVATE_KEY);
  const recipientSigner = new ccc.SignerCkbPrivateKey(rpcClient, RECIPIENT_PRIVATE_KEY);
  const client = new TranfrClient({
    client: new TestClient([600n, 0n, 1n], [walletCell(ownerLock)], [0n, 0n, 1n]) as unknown as ccc.Client,
  });
  const missingDeps = /has a type script; pass that script's cell deps/;

  await assert.rejects(() => client.renewTranfr({ cell, ownerSigner }), missingDeps);
  await assert.rejects(() => client.buildOwnerReclaim({ cell, ownerSigner }), missingDeps);
  // The owner lock is supplied, so the claim reaches (and fails at) the cell-dep check.
  await assert.rejects(
    () => client.buildRecoveryClaim({ cell, recipientSigner, ownerLock }),
    missingDeps,
  );
});

async function renewedDeadline(
  { deadline, tip, createdAt }: { deadline: bigint; tip: bigint; createdAt?: bigint },
  extra: { newDurationEpochs?: bigint; allowEarlierDeadline?: boolean } = {},
): Promise<bigint> {
  const rpcClientForLock = testClient([0n, 0n, 1n]);
  const ownerScript = await secp256k1LockOf(OWNER_PRIVATE_KEY, rpcClientForLock);
  const cell = buildTranfrCell({
    ownerLockHashPrefix: lockHashPrefix(ownerScript),
    recipientLockHashPrefix: dummyLockHashPrefix(0x22),
    deadlineSince: packSince(EPOCH_FRACTION_FLAG, deadline, 0n, 1n),
  });
  const commitEpoch = createdAt === undefined ? undefined : ([createdAt, 0n, 1n] as ccc.EpochLike);
  const rpcClient = new TestClient([tip, 0n, 1n], [walletCell(ownerScript)], commitEpoch) as unknown as ccc.Client;
  const ownerSigner = new ccc.SignerCkbPrivateKey(rpcClient, OWNER_PRIVATE_KEY);
  const client = new TranfrClient({ client: rpcClient });
  const tx = await client.renewTranfr({ cell, ownerSigner, ...extra });
  return decodeArgs(tx.outputs[0].lock.args).deadlineSince;
}

test("renewTranfr by default keeps a longer period instead of shortening it to 90 days", async () => {
  // Created at epoch 100 with a 1080-epoch (~180 day) period; renewed at epoch 300.
  const deadline = await renewedDeadline({ deadline: 1180n, tip: 300n, createdAt: 100n });
  assert.equal(deadline, packSince(EPOCH_FRACTION_FLAG, 300n + 1080n, 0n, 1n));
});

test("renewTranfr by default never renews for less than the 90-day default", async () => {
  // A 1-epoch demo cell renews for DEFAULT_DURATION_EPOCHS, not 1 epoch.
  const deadline = await renewedDeadline({ deadline: 101n, tip: 101n, createdAt: 100n });
  assert.equal(deadline, packSince(EPOCH_FRACTION_FLAG, 101n + DEFAULT_DURATION_EPOCHS, 0n, 1n));
});

test("renewTranfr refuses an explicit duration that would move the deadline earlier, unless allowed", async () => {
  const cell = { deadline: 1180n, tip: 300n, createdAt: 100n };
  await assert.rejects(() => renewedDeadline(cell, { newDurationEpochs: 540n }), /would move the deadline earlier/);

  const deadline = await renewedDeadline(cell, { newDurationEpochs: 540n, allowEarlierDeadline: true });
  assert.equal(deadline, packSince(EPOCH_FRACTION_FLAG, 300n + 540n, 0n, 1n));
});

test("renewTranfr rejects a zero, negative, or too-large explicit newDurationEpochs", async () => {
  const cell = { deadline: 1180n, tip: 300n, createdAt: 100n };
  await assert.rejects(() => renewedDeadline(cell, { newDurationEpochs: 0n }), /newDurationEpochs/);
  await assert.rejects(() => renewedDeadline(cell, { newDurationEpochs: -1n }), /newDurationEpochs/);
  await assert.rejects(
    () => renewedDeadline(cell, { newDurationEpochs: 0xffffffn, allowEarlierDeadline: true }),
    /too large/,
  );
});

test("renewTranfr without a duration fails clearly if the cell's creation block can't be found", async () => {
  await assert.rejects(
    () => renewedDeadline({ deadline: 1180n, tip: 300n }),
    /pass newDurationEpochs explicitly/,
  );
  // An explicit duration doesn't need the creation block.
  const deadline = await renewedDeadline({ deadline: 1180n, tip: 300n }, { newDurationEpochs: 1080n });
  assert.equal(deadline, packSince(EPOCH_FRACTION_FLAG, 300n + 1080n, 0n, 1n));
});

test("renewTranfr refuses an anyone-can-pay address as the new recipient unless allowUnsafeLock is set", async () => {
  const ownerScript = await secp256k1LockOf(OWNER_PRIVATE_KEY, new ccc.ClientPublicTestnet());
  const cell = buildTranfrCell({
    ownerLockHashPrefix: lockHashPrefix(ownerScript),
    recipientLockHashPrefix: dummyLockHashPrefix(0x22),
    deadlineSince: packSince(EPOCH_FRACTION_FLAG, 100n, 0n, 1n),
  });
  const rpcClient = new TestClient([200n, 0n, 1n], [walletCell(ownerScript)], [50n, 0n, 1n]) as unknown as ccc.Client;
  const ownerSigner = new ccc.SignerCkbPrivateKey(rpcClient, OWNER_PRIVATE_KEY);
  const client = new TranfrClient({ client: rpcClient });
  const acp = await rpcClient.getKnownScript(ccc.KnownScript.AnyoneCanPay);
  const acpLock = ccc.Script.from({ codeHash: acp.codeHash, hashType: acp.hashType, args: `0x${"aa".repeat(20)}` });

  await assert.rejects(
    () => client.renewTranfr({ cell, ownerSigner, newDurationEpochs: 10n, newRecipientLock: acpLock }),
    /anyone-can-pay/,
  );
});

/** Like MultiAddressSigner, but also *recommends* the decoy, so change sent to "the signer" lands there. */
class DecoyRecommendingSigner extends MultiAddressSigner {
  constructor(client: ccc.Client, privateKey: ccc.HexLike, private readonly decoy: ccc.Script) {
    super(client, privateKey, decoy);
  }

  async getRecommendedAddressObj(): Promise<ccc.Address> {
    return ccc.Address.fromScript(this.decoy, this.client);
  }
}

// A policy owned by a non-recommended address spends that address's only
// plain cell to authorize the renewal. If the change went to the recommended
// address, the next renewal would find nothing to authorize with.
test("renewTranfr returns the change to the owner address, not the signer's recommended address", async () => {
  const genericClient = new ccc.ClientPublicTestnet();
  const ownerScript = await secp256k1LockOf(OWNER_PRIVATE_KEY, genericClient);
  const decoyScript = await secp256k1LockOf(RECIPIENT_PRIVATE_KEY, genericClient);
  const cell = buildTranfrCell({
    ownerLockHashPrefix: lockHashPrefix(ownerScript),
    recipientLockHashPrefix: dummyLockHashPrefix(0x22),
    deadlineSince: packSince(EPOCH_FRACTION_FLAG, 100n, 0n, 1n),
  });
  const rpcClient = new TestClient([200n, 0n, 1n], [walletCell(ownerScript, 500_00000000n, 0xc1)], [50n, 0n, 1n]) as unknown as ccc.Client;
  const ownerSigner = new DecoyRecommendingSigner(rpcClient, OWNER_PRIVATE_KEY, decoyScript);
  const client = new TranfrClient({ client: rpcClient });

  const tx = await client.renewTranfr({ cell, ownerSigner, newDurationEpochs: 10n });

  const change = tx.outputs.slice(1);
  assert.ok(change.length > 0, "the renewal must return change");
  assert.ok(change.every((output) => output.lock.eq(ownerScript)), "change must go back to the owner address");
});

test("buildRecoveryClaim returns the change to the recipient address it authorized with", async () => {
  const genericClient = new ccc.ClientPublicTestnet();
  const ownerScript = await secp256k1LockOf(OWNER_PRIVATE_KEY, genericClient);
  const recipientScript = await secp256k1LockOf(RECIPIENT_PRIVATE_KEY, genericClient);
  const cell = buildTranfrCell({
    ownerLockHashPrefix: lockHashPrefix(ownerScript),
    recipientLockHashPrefix: lockHashPrefix(recipientScript),
    deadlineSince: packSince(EPOCH_FRACTION_FLAG, 540n, 0n, 1n),
  });
  const rpcClient = new TestClient([540n, 0n, 1n], [walletCell(recipientScript, 500_00000000n, 0xc2)]) as unknown as ccc.Client;
  const recipientSigner = new DecoyRecommendingSigner(rpcClient, RECIPIENT_PRIVATE_KEY, ownerScript);
  const client = new TranfrClient({ client: rpcClient });

  const tx = await client.buildRecoveryClaim({ cell, recipientSigner, toLock: recipientScript });

  assert.ok(tx.outputs.slice(1).every((output) => output.lock.eq(recipientScript)), "change must go to the recipient address");
});

test("getTranfrStatus reports a non-epoch deadline as invalid, never claimable, with no countdown", async () => {
  const cell = buildTranfrCell({
    ownerLockHashPrefix: dummyLockHashPrefix(0x11),
    recipientLockHashPrefix: dummyLockHashPrefix(0x22),
    // Absolute block-number metric (top byte 0x00): the recipient path rejects it forever.
    deadlineSince: 1_000n,
  });
  const client = new TranfrClient({ client: testClient([5000n, 0n, 1n], [cell]) });
  const status = await client.getTranfrStatus(cell.outPoint);
  assert.equal(status.deadlineValid, false);
  assert.equal(status.isClaimable, false);
  assert.equal(status.epochsRemaining, 0n);

  const valid = buildTranfrCell({
    ownerLockHashPrefix: dummyLockHashPrefix(0x11),
    recipientLockHashPrefix: dummyLockHashPrefix(0x22),
    deadlineSince: packSince(EPOCH_FRACTION_FLAG, 600n, 0n, 1n),
  });
  const validClient = new TranfrClient({ client: testClient([500n, 0n, 1n], [valid]) });
  assert.equal((await validClient.getTranfrStatus(valid.outPoint)).deadlineValid, true);
});

test("renew, reclaim and claim refuse a cell that isn't locked by the configured deployment", async () => {
  const ownerScript = await secp256k1LockOf(OWNER_PRIVATE_KEY, new ccc.ClientPublicTestnet());
  const tranfrCell = buildTranfrCell({
    ownerLockHashPrefix: lockHashPrefix(ownerScript),
    recipientLockHashPrefix: lockHashPrefix(ownerScript),
    deadlineSince: packSince(EPOCH_FRACTION_FLAG, 100n, 0n, 1n),
  });
  const foreign = ccc.Cell.from({
    outPoint: tranfrCell.outPoint,
    cellOutput: {
      capacity: tranfrCell.cellOutput.capacity,
      lock: { codeHash: `0x${"11".repeat(32)}`, hashType: "type", args: tranfrCell.cellOutput.lock.args },
    },
    outputData: "0x",
  });
  const rpcClient = new TestClient([200n, 0n, 1n], [walletCell(ownerScript)], [50n, 0n, 1n]) as unknown as ccc.Client;
  const signer = new ccc.SignerCkbPrivateKey(rpcClient, OWNER_PRIVATE_KEY);
  const client = new TranfrClient({ client: rpcClient });

  await assert.rejects(() => client.renewTranfr({ cell: foreign, ownerSigner: signer, newDurationEpochs: 10n }), /not a Tranfr cell/);
  await assert.rejects(() => client.buildOwnerReclaim({ cell: foreign, ownerSigner: signer }), /not a Tranfr cell/);
  await assert.rejects(() => client.buildRecoveryClaim({ cell: foreign, recipientSigner: signer }), /not a Tranfr cell/);
});
