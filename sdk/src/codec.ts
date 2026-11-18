import * as ccc from "@ckb-ccc/core";
import { TranfrArgs } from "./types.js";

/**
 * Fixed byte length of Tranfr script args: 20 + 20 + 8 = 48 bytes.
 * Per docs/spec.md §2.
 */
export const ARGS_LEN = 48;

/**
 * Expected byte length for a lock-hash prefix (first 20 bytes of a
 * Blake2b-256 script hash).
 */
export const LOCK_HASH_PREFIX_LEN = 20;

/**
 * Encodes a 64-bit unsigned integer into 8 little-endian bytes.
 */
export function u64ToLeBytes(value: bigint): Uint8Array {
  if (value < 0n || value > 0xffff_ffff_ffff_ffffn) {
    throw new RangeError(
      `deadlineSince must be an unsigned 64-bit integer, got: ${value.toString()}`
    );
  }
  const buf = new Uint8Array(8);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  view.setBigUint64(0, value, true);
  return buf;
}

/**
 * Decodes 8 little-endian bytes into an unsigned 64-bit integer.
 */
export function u64FromLeBytes(bytes: Uint8Array, offset = 0): bigint {
  if (bytes.length < offset + 8) {
    throw new RangeError(
      `Not enough bytes to read u64: expected at least ${offset + 8}, got ${bytes.length}`
    );
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
  return view.getBigUint64(0, true);
}

/**
 * Encodes Tranfr script args into a 48-byte hex string (0x-prefixed).
 *
 * Byte layout:
 * - [0..20]: ownerLockHashPrefix (20 bytes)
 * - [20..40]: recipientLockHashPrefix (20 bytes)
 * - [40..48]: deadline_since (8 bytes, little-endian u64)
 */
export function encodeArgs(args: TranfrArgs): ccc.Hex {
  const ownerBytes = ccc.bytesFrom(args.ownerLockHashPrefix);
  if (ownerBytes.length !== LOCK_HASH_PREFIX_LEN) {
    throw new Error(
      `Invalid ownerLockHashPrefix length: expected ${LOCK_HASH_PREFIX_LEN} bytes, got ${ownerBytes.length}`
    );
  }

  const recipientBytes = ccc.bytesFrom(args.recipientLockHashPrefix);
  if (recipientBytes.length !== LOCK_HASH_PREFIX_LEN) {
    throw new Error(
      `Invalid recipientLockHashPrefix length: expected ${LOCK_HASH_PREFIX_LEN} bytes, got ${recipientBytes.length}`
    );
  }

  const deadlineBytes = u64ToLeBytes(args.deadlineSince);

  const out = new Uint8Array(ARGS_LEN);
  out.set(ownerBytes, 0);
  out.set(recipientBytes, 20);
  out.set(deadlineBytes, 40);

  return ccc.hexFrom(out);
}

/**
 * Decodes a 48-byte Tranfr script args into its constituent fields.
 */
export function decodeArgs(argsBytesLike: ccc.HexLike | Uint8Array): TranfrArgs {
  const bytes = ccc.bytesFrom(argsBytesLike);
  if (bytes.length !== ARGS_LEN) {
    throw new Error(
      `Invalid Tranfr args length: expected ${ARGS_LEN} bytes, got ${bytes.length}`
    );
  }

  const ownerLockHashPrefix = ccc.hexFrom(bytes.slice(0, 20));
  const recipientLockHashPrefix = ccc.hexFrom(bytes.slice(20, 40));
  const deadlineSince = u64FromLeBytes(bytes, 40);

  return {
    ownerLockHashPrefix,
    recipientLockHashPrefix,
    deadlineSince,
  };
}

/**
 * The first 20 bytes of a script's lock hash, as a 0x-prefixed hex string —
 * what Tranfr's args store for a role's lock (docs/spec.md §2).
 */
export function lockHashPrefix(lock: ccc.ScriptLike): ccc.Hex {
  const hash = ccc.Script.from(lock).hash();
  return ccc.hexFrom(ccc.bytesFrom(hash).slice(0, LOCK_HASH_PREFIX_LEN));
}
