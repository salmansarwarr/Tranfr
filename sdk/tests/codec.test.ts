import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as ccc from "@ckb-ccc/core";
import {
  encodeArgs,
  decodeArgs,
  lockHashPrefix,
  ARGS_LEN,
  LOCK_HASH_PREFIX_LEN,
  TranfrArgs,
} from "../src/index.js";

// Load cross-language golden vectors
const goldenVectorsPath = path.resolve("reference/golden_vectors.json");
const goldenVectors = JSON.parse(fs.readFileSync(goldenVectorsPath, "utf-8"));

test("Golden vectors: args encoding and decoding match byte-for-byte", () => {
  for (const vec of goldenVectors.args) {
    const logicalArgs: TranfrArgs = {
      ownerLockHashPrefix: vec.ownerLockHashPrefix,
      recipientLockHashPrefix: vec.recipientLockHashPrefix,
      deadlineSince: BigInt(vec.deadlineSince),
    };

    // 1. encode matches expectedHex
    const encoded = encodeArgs(logicalArgs);
    assert.equal(
      encoded.toLowerCase(),
      vec.expectedHex.toLowerCase(),
      `Encoding mismatch for vector: ${vec.description}`
    );

    // 2. decode from expectedHex matches original logical fields
    const decoded = decodeArgs(vec.expectedHex);
    assert.equal(
      decoded.ownerLockHashPrefix.toLowerCase(),
      vec.ownerLockHashPrefix.toLowerCase(),
      `Decoded ownerLockHashPrefix mismatch for vector: ${vec.description}`
    );
    assert.equal(
      decoded.recipientLockHashPrefix.toLowerCase(),
      vec.recipientLockHashPrefix.toLowerCase(),
      `Decoded recipientLockHashPrefix mismatch for vector: ${vec.description}`
    );
    assert.equal(
      decoded.deadlineSince,
      BigInt(vec.deadlineSince),
      `Decoded deadlineSince mismatch for vector: ${vec.description}`
    );
  }
});

test("Roundtrip: encodeArgs -> decodeArgs -> encodeArgs", () => {
  const original: TranfrArgs = {
    ownerLockHashPrefix: "0x1234567890abcdef1234567890abcdef12345678",
    recipientLockHashPrefix: "0xfedcba0987654321fedcba0987654321fedcba09",
    deadlineSince: 0x2000000000001234n,
  };

  const encoded = encodeArgs(original);
  assert.equal(ccc.bytesFrom(encoded).length, ARGS_LEN);

  const decoded = decodeArgs(encoded);
  assert.deepEqual(decoded, original);

  const reEncoded = encodeArgs(decoded);
  assert.equal(reEncoded, encoded);
});

test("lockHashPrefix returns the first 20 bytes of a script's hash", () => {
  const lock = ccc.Script.from({ codeHash: `0x${"11".repeat(32)}`, hashType: "type", args: "0x" });
  const prefix = lockHashPrefix(lock);
  assert.equal(ccc.bytesFrom(prefix).length, LOCK_HASH_PREFIX_LEN);
  assert.equal(prefix, ccc.hexFrom(ccc.bytesFrom(lock.hash()).slice(0, LOCK_HASH_PREFIX_LEN)));
});

test("Defensive: encodeArgs rejects invalid inputs", () => {
  const validPrefix = "0x" + "00".repeat(20);

  // Short owner prefix
  assert.throws(
    () =>
      encodeArgs({
        ownerLockHashPrefix: ("0x" + "00".repeat(19)) as ccc.Hex,
        recipientLockHashPrefix: validPrefix as ccc.Hex,
        deadlineSince: 100n,
      }),
    /Invalid ownerLockHashPrefix length/
  );

  // Long recipient prefix
  assert.throws(
    () =>
      encodeArgs({
        ownerLockHashPrefix: validPrefix as ccc.Hex,
        recipientLockHashPrefix: ("0x" + "00".repeat(21)) as ccc.Hex,
        deadlineSince: 100n,
      }),
    /Invalid recipientLockHashPrefix length/
  );

  // Negative deadline
  assert.throws(
    () =>
      encodeArgs({
        ownerLockHashPrefix: validPrefix as ccc.Hex,
        recipientLockHashPrefix: validPrefix as ccc.Hex,
        deadlineSince: -1n,
      }),
    /RangeError/
  );

  // Out of range u64 deadline
  assert.throws(
    () =>
      encodeArgs({
        ownerLockHashPrefix: validPrefix as ccc.Hex,
        recipientLockHashPrefix: validPrefix as ccc.Hex,
        deadlineSince: 0x1_0000_0000_0000_0000n,
      }),
    /RangeError/
  );
});

test("Defensive: decodeArgs rejects invalid lengths", () => {
  assert.throws(() => decodeArgs("0x"), /Invalid Tranfr args length/);
  assert.throws(
    () => decodeArgs(("0x" + "00".repeat(47)) as ccc.Hex),
    /Invalid Tranfr args length: expected 48 bytes, got 47/
  );
  assert.throws(
    () => decodeArgs(("0x" + "00".repeat(49)) as ccc.Hex),
    /Invalid Tranfr args length: expected 48 bytes, got 49/
  );
});
