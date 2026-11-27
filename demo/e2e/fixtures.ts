import { expect, type Page } from "@playwright/test";
import { ccc } from "@ckb-ccc/connector-react";
import { JsonRpcTransformers } from "@ckb-ccc/core/advanced";
import fs from "node:fs";
import path from "node:path";
import { ethAddressOf } from "./test-wallet";

/**
 * Offline fixtures shared by the CI e2e specs. The page's CKB JSON-RPC traffic
 * (WebSocket first, HTTP fallback) is answered by `MockChain`, a small
 * in-memory UTXO set that records every transaction the app submits and makes
 * its outputs live, so a spec can decode exactly what each button built.
 */

type Json = Record<string, unknown>;
type JsonCell = { out_point: { tx_hash: string; index: string }; output: Json; output_data: string };

// The deployed code hash the app checks every Tranfr cell against.
const CONFIG_SOURCE = fs.readFileSync(path.resolve(process.cwd(), "../sdk/src/config.ts"), "utf8");
export const TRANFR_CODE_HASH = CONFIG_SOURCE.match(/codeHash: "(0x[0-9a-f]{64})"/)![1] as ccc.Hex;

export const COMMIT_EPOCH = ccc.Epoch.from([900n, 0n, 1000n]);
export const DEADLINE_EPOCH = ccc.Epoch.from([1100n, 0n, 1000n]);
/** Before the deadline above. */
export const TIP_BEFORE_DEADLINE = ccc.Epoch.from([1000n, 0n, 1000n]);
/** After it, so the recipient path is open. */
export const TIP_AFTER_DEADLINE = ccc.Epoch.from([1200n, 0n, 1000n]);

const EPOCH_FRACTION_FLAG = 0x20n;

export function sinceOf(epoch: ccc.Epoch): bigint {
  return (EPOCH_FRACTION_FLAG << 56n) | (epoch.denominator << 40n) | (epoch.numerator << 24n) | epoch.integer;
}

/** The 20-byte lock-hash prefix the Tranfr lock stores per role. */
export function prefix(script: ccc.Script): ccc.Hex {
  return script.hash().slice(0, 42) as ccc.Hex;
}

export function tranfrLock(owner: ccc.Script, recipient: ccc.Script, deadline = DEADLINE_EPOCH): ccc.Script {
  const deadlineBytes = new Uint8Array(8);
  new DataView(deadlineBytes.buffer).setBigUint64(0, sinceOf(deadline), true);
  return ccc.Script.from({
    codeHash: TRANFR_CODE_HASH,
    hashType: "type",
    args: ccc.hexFrom(ccc.bytesConcat(ccc.bytesFrom(prefix(owner)), ccc.bytesFrom(prefix(recipient)), deadlineBytes)),
  });
}

/** recipient_lock_hash_prefix is bytes 20..40 of the 48-byte args. */
export function recipientPrefixOf(args: string): string {
  return `0x${args.slice(2 + 40, 2 + 80)}`;
}

export async function secp256k1Lock(key: ccc.Hex): Promise<ccc.Script> {
  return (await new ccc.SignerCkbPrivateKey(new ccc.ClientPublicTestnet(), key).getAddressObjSecp256k1()).script;
}

export function addressOf(script: ccc.Script): string {
  return ccc.Address.fromScript(script, new ccc.ClientPublicTestnet()).toString();
}

/**
 * Every CKB address CCC's EVM signer reports for the test wallet's account,
 * recommended first: Omnilock, legacy Omnilock, PW-lock. The in-page signer
 * the demo gets through the connector derives the same list.
 */
export async function testWalletAddresses(walletKey: Uint8Array): Promise<ccc.Script[]> {
  const signer = new ccc.SignerEvmAddressReadonly(new ccc.ClientPublicTestnet(), ethAddressOf(walletKey));
  const [recommended, all] = await Promise.all([signer.getRecommendedAddressObj(), signer.getAddressObjs()]);
  expect(all[0].script.eq(recommended.script), "recommended address is listed first").toBe(true);
  return all.map((a) => a.script);
}

/** Connects the EIP-6963 test wallet (installTestWallet) through the demo's CCC connector. */
export async function connectTestWallet(page: Page) {
  await page.getByRole("button", { name: "Connect wallet", exact: true }).click();
  await page.getByText("Tranfr Test Wallet").click();
  await expect(page.locator(".wallet-row").getByRole("button", { name: "Disconnect", exact: true })).toBeVisible();
}

export async function trackCells(page: Page, cells: { txHash: string; index: number; durationEpochs?: number }[]) {
  await page.addInitScript((tracked) => localStorage.setItem("tranfr-demo:cells", JSON.stringify(tracked)), cells);
}

function header(epoch: ccc.Epoch, number: bigint, hash: string, timestamp: bigint): Json {
  return {
    compact_target: "0x1d0827f7",
    dao: `0x${"00".repeat(32)}`,
    epoch: ccc.numToHex(epoch.toNum()),
    extra_hash: `0x${"00".repeat(32)}`,
    hash,
    nonce: "0x0",
    number: ccc.numToHex(number),
    parent_hash: `0x${"00".repeat(32)}`,
    proposals_hash: `0x${"00".repeat(32)}`,
    timestamp: ccc.numToHex(timestamp),
    transactions_root: `0x${"00".repeat(32)}`,
    version: "0x0",
  };
}

export class MockChain {
  readonly live = new Map<string, JsonCell>();
  readonly txs = new Map<string, { tx: Json; blockHash: string }>();
  readonly submitted: ccc.Transaction[] = [];
  private readonly now = BigInt(Date.now());
  private static readonly COMMIT_BLOCK = `0x${"cc".repeat(32)}`;
  private static readonly TIP_BLOCK = `0x${"dd".repeat(32)}`;
  private seeds = 0;

  /** Mutable, so a spec can move the chain past a deadline while a page is open. */
  constructor(public tipEpoch: ccc.Epoch = TIP_BEFORE_DEADLINE) {}

  private addTx(tx: ccc.Transaction, blockHash: string) {
    const json = JsonRpcTransformers.transactionFrom(tx) as unknown as Json;
    const txHash = tx.hash();
    this.txs.set(txHash, { tx: json, blockHash });
    for (const input of tx.inputs) this.live.delete(`${input.previousOutput.txHash}:${Number(input.previousOutput.index)}`);
    tx.outputs.forEach((output, i) => {
      this.live.set(`${txHash}:${i}`, {
        out_point: { tx_hash: txHash, index: ccc.numToHex(i) },
        output: JsonRpcTransformers.cellOutputFrom(output) as unknown as Json,
        output_data: tx.outputsData[i] ?? "0x",
      });
    });
    return txHash;
  }

  /** Commits plain cells (and Tranfr cells) as already on chain; returns the tx hash. */
  seed(outputs: { lock: ccc.Script; ckb: number }[]): ccc.Hex {
    // A distinct header dep keeps every seeded transaction's hash unique.
    const tx = ccc.Transaction.from({
      headerDeps: [ccc.hexFrom(ccc.numLeToBytes(++this.seeds, 32))],
      outputs: outputs.map((o) => ({ lock: o.lock, capacity: ccc.fixedPointFrom(o.ckb) })),
      outputsData: outputs.map(() => "0x"),
    });
    return this.addTx(tx, MockChain.COMMIT_BLOCK) as ccc.Hex;
  }

  /** True when some input of `tx` spends a cell locked to exactly `lock`. */
  spendsFrom(tx: ccc.Transaction, lock: ccc.Script): boolean {
    const wanted = JSON.stringify(JsonRpcTransformers.scriptFrom(lock));
    return tx.inputs.some((input) => {
      const json = this.txs.get(input.previousOutput.txHash)?.tx as { outputs: { lock: Json }[] } | undefined;
      return JSON.stringify(json?.outputs[Number(input.previousOutput.index)]?.lock) === wanted;
    });
  }

  handle(method: string, params: unknown[]): unknown {
    switch (method) {
      case "get_tip_header":
        return header(this.tipEpoch, 20_000n, MockChain.TIP_BLOCK, this.now);
      case "get_tip_block_number":
        return ccc.numToHex(20_000n);
      case "get_header_by_number": {
        // 2000 blocks / 1 epoch earlier: a ~4h-per-epoch clock.
        const n = ccc.numFrom(params[0] as string);
        const earlier = ccc.Epoch.from([this.tipEpoch.integer - 1n, 0n, 1000n]);
        return header(earlier, n, `0x${"ee".repeat(32)}`, this.now - 4n * 3_600_000n);
      }
      case "get_header": {
        const hash = params[0] as string;
        const epoch = hash === MockChain.COMMIT_BLOCK ? COMMIT_EPOCH : this.tipEpoch;
        return header(epoch, 10_000n, hash, this.now);
      }
      case "get_live_cell": {
        const op = params[0] as { tx_hash: string; index: string };
        const cell = this.live.get(`${op.tx_hash}:${Number(op.index)}`);
        if (!cell) return { cell: null, status: "unknown" };
        return {
          cell: { output: cell.output, data: { content: cell.output_data, hash: ccc.hashCkb(cell.output_data) } },
          status: "live",
        };
      }
      case "get_transaction": {
        const entry = this.txs.get(params[0] as string);
        if (!entry) return { transaction: null, tx_status: { status: "unknown" } };
        return {
          transaction: entry.tx,
          tx_status: { status: "committed", block_hash: entry.blockHash, block_number: "0x2710" },
        };
      }
      case "get_cells": {
        const key = params[0] as { script: Json; script_type: string };
        const objects = [...this.live.values()].filter(
          (cell) =>
            key.script_type === "lock" &&
            JSON.stringify(cell.output.lock) === JSON.stringify(key.script) &&
            !cell.output.type &&
            cell.output_data === "0x",
        );
        return { last_cursor: "0x", objects: objects.map((c) => ({ ...c, block_number: "0x2710", tx_index: "0x0" })) };
      }
      case "get_cells_capacity": {
        const key = params[0] as { script: Json };
        const total = [...this.live.values()]
          .filter((cell) => JSON.stringify(cell.output.lock) === JSON.stringify(key.script))
          .reduce((sum, cell) => sum + ccc.numFrom(cell.output.capacity as string), 0n);
        return { capacity: ccc.numToHex(total), block_hash: MockChain.TIP_BLOCK, block_number: "0x4e20" };
      }
      case "get_fee_rate_statistics":
        return { mean: "0x3e8", median: "0x3e8" };
      case "send_transaction": {
        const tx = ccc.Transaction.from(JsonRpcTransformers.transactionTo(params[0] as never));
        this.submitted.push(tx);
        return this.addTx(tx, MockChain.TIP_BLOCK);
      }
      default:
        throw new Error(`unmocked RPC method ${method}`);
    }
  }

  async install(page: Page) {
    const answer = (raw: string): string => {
      const parsed = JSON.parse(raw);
      const one = (req: { id: unknown; method: string; params?: unknown[] }) => {
        try {
          return { jsonrpc: "2.0", id: req.id, result: this.handle(req.method, req.params ?? []) };
        } catch (err) {
          return { jsonrpc: "2.0", id: req.id, error: { code: -1, message: String(err) } };
        }
      };
      return JSON.stringify(Array.isArray(parsed) ? parsed.map(one) : one(parsed));
    };
    await page.routeWebSocket(/testnet\.(ckb\.dev|ckbapp\.dev)/, (ws) => {
      ws.onMessage((message) => ws.send(answer(String(message))));
    });
    await page.route(/testnet\.(ckb\.dev|ckbapp\.dev)/, async (route) => {
      await route.fulfill({ contentType: "application/json", body: answer(route.request().postData() ?? "{}") });
    });
  }
}
