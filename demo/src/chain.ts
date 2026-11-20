import { ccc } from "@ckb-ccc/connector-react";
import { TranfrClient, NOMINAL_HOURS_PER_EPOCH, lockHashPrefix } from "../../sdk/src/index.js";

export const client = new ccc.ClientPublicTestnet();
export const tranfr = new TranfrClient({ client });

export const EXPLORER_URL = "https://pudge.explorer.nervos.org";

/** Shared polling cadence for anything re-fetched periodically (chain clock, balances). */
export const REFRESH_INTERVAL_MS = 30_000;

export function txUrl(txHash: string): string {
  return `${EXPLORER_URL}/transaction/${txHash}`;
}

export function generatePrivateKey(): ccc.Hex {
  return ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32)));
}

export function normalizePrivateKey(input: string): ccc.Hex | undefined {
  const trimmed = input.trim();
  const hex = trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`;
  return /^0x[0-9a-fA-F]{64}$/.test(hex) ? (hex.toLowerCase() as ccc.Hex) : undefined;
}

/**
 * An account the demo can sign transactions with — either a `ccc.Signer` the
 * host injected (wallet mode, no private key ever touches this app) or one
 * this demo built itself from a test key (standalone mode / scripted testnet
 * runs). Everything downstream of identity resolution (CreateScreen,
 * PolicyDashboard, KeyCard) reads only this shape, never a raw key.
 */
export interface Identity {
  signer: ccc.Signer;
  script: ccc.Script;
  lockHash: ccc.Hex;
  lockHashPrefix: ccc.Hex;
  address: string;
}

/** An `Identity` backed by a private key this demo itself holds (standalone mode / scripted testnet runs only). */
export interface KeyIdentity extends Identity {
  privateKey: ccc.Hex;
}

/**
 * Authorization is delegated (docs/security-model.md): a spend is authorized
 * by presenting an input locked to this key's own default secp256k1_blake160
 * lock, not by a signature the Tranfr lock itself verifies. That lock is
 * still this key's identity for the dashboard's purposes.
 *
 * Only for the standalone demo's own generated/imported keys and the
 * scripted testnet runs — wallet mode never calls this (`identityFromSigner`
 * instead), so a real host's private key is never read by this app.
 */
export async function identityOf(privateKey: ccc.Hex): Promise<KeyIdentity> {
  const signer = new ccc.SignerCkbPrivateKey(client, privateKey);
  const address = await signer.getAddressObjSecp256k1();
  return {
    privateKey,
    signer,
    script: address.script,
    lockHash: address.script.hash(),
    lockHashPrefix: lockHashPrefix(address.script),
    address: address.toString(),
  };
}

/**
 * Derives an `Identity` from an arbitrary `ccc.Signer` — the wallet-mode
 * path. The signer may be backed by a browser extension, hardware wallet, or
 * anything else CCC supports; this never asks it for a private key, only for
 * its own recommended address.
 */
export async function identityFromSigner(signer: ccc.Signer): Promise<Identity> {
  const address = await signer.getRecommendedAddressObj();
  return {
    signer,
    script: address.script,
    lockHash: address.script.hash(),
    lockHashPrefix: lockHashPrefix(address.script),
    address: address.toString(),
  };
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
