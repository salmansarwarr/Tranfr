import { ccc } from "@ckb-ccc/connector-react";
import { TranfrClient, NOMINAL_HOURS_PER_EPOCH, decodeArgs, lockHashPrefix } from "../../sdk/src/index.js";

export const client = new ccc.ClientPublicTestnet();
export const tranfr = new TranfrClient({ client });

export const EXPLORER_URL = "https://pudge.explorer.nervos.org";

/** Shared polling cadence for anything re-fetched periodically (chain clock, balances). */
export const REFRESH_INTERVAL_MS = 30_000;

export function txUrl(txHash: string): string {
  return `${EXPLORER_URL}/transaction/${txHash}`;
}

/** One address a signer controls, with the 20-byte prefix the Tranfr lock compares against. */
export interface WalletAddress {
  script: ccc.Script;
  lockHashPrefix: ccc.Hex;
  address: string;
}

/**
 * The signed-in account: a connected CCC wallet, or a signer injected by a
 * host wallet. This app never holds a private key.
 *
 * A signer can control several addresses — CCC's EVM (MetaMask) signer
 * reports Omnilock, legacy Omnilock and PW-lock addresses for one account,
 * and CKB key signers add anyone-can-pay addresses once those hold cells.
 * A policy can name any of them for a role, and the SDK authorizes with
 * whichever one matches (`docs/security-model.md`), so role checks must use
 * the whole set: `holdsRole`, never a comparison against `primary` alone.
 */
export interface Identity {
  signer: ccc.Signer;
  /** The signer's recommended address: the one that owns new policies and receives change. */
  primary: WalletAddress;
  /** Every address the signer reports, `primary` first. */
  addresses: WalletAddress[];
}

function walletAddressOf(address: { script: ccc.ScriptLike; toString(): string }): WalletAddress {
  const script = ccc.Script.from(address.script);
  return { script, lockHashPrefix: lockHashPrefix(script), address: address.toString() };
}

export async function identityFromSigner(signer: ccc.Signer): Promise<Identity> {
  const [recommended, all] = await Promise.all([signer.getRecommendedAddressObj(), signer.getAddressObjs()]);
  const primary = walletAddressOf(recommended);
  // One entry per lock, primary first, even if the signer lists a lock twice.
  const byPrefix = new Map([[primary.lockHashPrefix, primary]]);
  for (const address of all.map(walletAddressOf)) {
    if (!byPrefix.has(address.lockHashPrefix)) byPrefix.set(address.lockHashPrefix, address);
  }
  return { signer, primary, addresses: [...byPrefix.values()] };
}

/** The address of `identity` whose lock matches a policy role's stored prefix, if any. */
export function addressForRole(identity: Identity | undefined, rolePrefix: string): WalletAddress | undefined {
  return identity?.addresses.find((a) => a.lockHashPrefix === rolePrefix);
}

export function holdsRole(identity: Identity | undefined, rolePrefix: string): boolean {
  return addressForRole(identity, rolePrefix) !== undefined;
}

export async function scriptFromAddress(address: string): Promise<ccc.Script> {
  return (await ccc.Address.fromString(address.trim(), client)).script;
}

/** Sends a fully signed transaction and waits until it is committed. */
export async function sendAndWait(tx: ccc.Transaction): Promise<ccc.Hex> {
  const txHash = await client.sendTransaction(tx);
  await client.waitTransaction(txHash, 0, 180_000);
  return txHash;
}

export function epochToNumber(epoch: ccc.Epoch): number {
  const denominator = Number(epoch.denominator);
  return Number(epoch.integer) + (denominator === 0 ? 0 : Number(epoch.numerator) / denominator);
}

export function sinceToEpoch(since: bigint): ccc.Epoch {
  return ccc.Epoch.fromNum(since & 0x00ff_ffff_ffff_ffffn);
}

/**
 * The period a renewal actually set: its new deadline (output 0's args) minus
 * the tip epoch it was built against, rounded to whole epochs. The SDK picks
 * the period itself when none is given (the cell's own, at least 540 epochs),
 * so the page reads it back from the transaction instead of assuming.
 */
export function renewedPeriodEpochs(tx: ccc.Transaction, tipEpochSince: bigint): number | undefined {
  const lock = tx.outputs[0]?.lock;
  if (!lock) return undefined;
  const deadline = decodeArgs(lock.args).deadlineSince;
  const period = epochToNumber(sinceToEpoch(deadline)) - epochToNumber(sinceToEpoch(tipEpochSince));
  return period > 0 ? Math.round(period) : undefined;
}

export function formatEpoch(epoch: ccc.Epoch): string {
  return `${epoch.integer} + ${epoch.numerator}/${epoch.denominator}`;
}

export interface ChainClock {
  tipEpoch: number;
  tipTimestampMs: number;
  msPerEpoch: number;
  /** True when the live sample failed and the nominal 4h epoch was used instead. */
  nominal: boolean;
}

const EPOCH_SAMPLE_BLOCKS = 2000n;

/**
 * Epoch wall-clock length drifts with difficulty adjustment (docs/epoch-length.md),
 * so countdowns use the live rate over the last ~2000 blocks, not a constant.
 */
export async function readChainClock(): Promise<ChainClock> {
  const tip = await client.getTipHeader();
  const tipEpoch = epochToNumber(tip.epoch);
  const pastNumber = tip.number > EPOCH_SAMPLE_BLOCKS ? tip.number - EPOCH_SAMPLE_BLOCKS : 0n;
  const past = await client.getHeaderByNumber(pastNumber);

  const epochsElapsed = past ? tipEpoch - epochToNumber(past.epoch) : 0;
  if (past && epochsElapsed > 0) {
    return {
      tipEpoch,
      tipTimestampMs: Number(tip.timestamp),
      msPerEpoch: Number(tip.timestamp - past.timestamp) / epochsElapsed,
      nominal: false,
    };
  }
  return {
    tipEpoch,
    tipTimestampMs: Number(tip.timestamp),
    msPerEpoch: NOMINAL_HOURS_PER_EPOCH * 3_600_000,
    nominal: true,
  };
}

export function estimateEpochTimeMs(clock: ChainClock, epoch: number): number {
  return clock.tipTimestampMs + (epoch - clock.tipEpoch) * clock.msPerEpoch;
}

export function formatDuration(ms: number): string {
  if (ms <= 0) return "0s";
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  return `${minutes}m ${seconds}s`;
}

export function shortHex(hex: string, chars = 8): string {
  return hex.length <= chars * 2 + 2 ? hex : `${hex.slice(0, chars + 2)}…${hex.slice(-chars)}`;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** CKB amount with thousands separators, as the dashboard's asset panel shows it. */
export function formatCkb(value: ccc.Num): string {
  const text = ccc.fixedPointToString(value);
  const [whole, fraction] = text.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction ? `${grouped}.${fraction}` : grouped;
}
