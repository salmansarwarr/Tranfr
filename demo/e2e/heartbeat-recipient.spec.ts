import { test, expect, type Page } from "@playwright/test";
import { ccc } from "@ckb-ccc/connector-react";
import { JsonRpcTransformers } from "@ckb-ccc/core/advanced";
import fs from "node:fs";
import path from "node:path";

/**
 * UI regression for "Send heartbeat" carrying over a draft recipient from the
 * advanced "Update policy" form (GitHub issue #2). Runs offline: the page's
 * CKB JSON-RPC traffic (WebSocket first, HTTP fallback) is answered by a
 * small in-memory chain below, which records every transaction the app
 * submits and makes its outputs live, so the test can decode exactly what the
 * dashboard built when each button was clicked.
 */

type Json = Record<string, unknown>;
type JsonCell = { out_point: { tx_hash: string; index: string }; output: Json; output_data: string };

// The deployed code hash the app checks every Tranfr cell against.
const CONFIG_SOURCE = fs.readFileSync(path.resolve(process.cwd(), "../sdk/src/config.ts"), "utf8");
const TRANFR_CODE_HASH = CONFIG_SOURCE.match(/codeHash: "(0x[0-9a-f]{64})"/)![1] as ccc.Hex;

const OWNER_KEY: ccc.Hex = `0x${"00".repeat(31)}01`;
const RECIPIENT_KEY: ccc.Hex = `0x${"00".repeat(31)}02`;
const DRAFT_RECIPIENT_KEY: ccc.Hex = `0x${"00".repeat(31)}03`;

const TIP_EPOCH = ccc.Epoch.from([1000n, 0n, 1000n]);
const COMMIT_EPOCH = ccc.Epoch.from([900n, 0n, 1000n]);
const DEADLINE_EPOCH = ccc.Epoch.from([1100n, 0n, 1000n]);
const EPOCH_FRACTION_FLAG = 0x20n;

function sinceOf(epoch: ccc.Epoch): bigint {
  return (EPOCH_FRACTION_FLAG << 56n) | (epoch.denominator << 40n) | (epoch.numerator << 24n) | epoch.integer;
}

function prefix(script: ccc.Script): ccc.Hex {
  return script.hash().slice(0, 42) as ccc.Hex;
}

function encodeArgs(owner: ccc.Hex, recipient: ccc.Hex, deadlineSince: bigint): ccc.Hex {
  const deadline = new Uint8Array(8);
  new DataView(deadline.buffer).setBigUint64(0, deadlineSince, true);
  return ccc.hexFrom(ccc.bytesConcat(ccc.bytesFrom(owner), ccc.bytesFrom(recipient), deadline));
}

/** recipient_lock_hash_prefix is bytes 20..40 of the 48-byte args. */
function recipientPrefixOf(args: string): string {
  return `0x${args.slice(2 + 40, 2 + 80)}`;
}

async function secp256k1Lock(key: ccc.Hex): Promise<ccc.Script> {
  return (await new ccc.SignerCkbPrivateKey(new ccc.ClientPublicTestnet(), key).getAddressObjSecp256k1()).script;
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

class MockChain {
  readonly live = new Map<string, JsonCell>();
  readonly txs = new Map<string, { tx: Json; blockHash: string }>();
  readonly submitted: ccc.Transaction[] = [];
  private readonly now = BigInt(Date.now());
  private static readonly COMMIT_BLOCK = `0x${"cc".repeat(32)}`;
  private static readonly TIP_BLOCK = `0x${"dd".repeat(32)}`;

  addTx(tx: ccc.Transaction, blockHash: string) {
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

  seed(tx: ccc.Transaction) {
    return this.addTx(tx, MockChain.COMMIT_BLOCK);
  }

  handle(method: string, params: unknown[]): unknown {
    switch (method) {
      case "get_tip_header":
        return header(TIP_EPOCH, 20_000n, MockChain.TIP_BLOCK, this.now);
      case "get_tip_block_number":
        return ccc.numToHex(20_000n);
      case "get_header_by_number": {
        // 2000 blocks / 1 epoch earlier: a ~4h-per-epoch clock.
        const n = ccc.numFrom(params[0] as string);
        return header(ccc.Epoch.from([999n, 0n, 1000n]), n, `0x${"ee".repeat(32)}`, this.now - 4n * 3_600_000n);
      }
      case "get_header": {
        const hash = params[0] as string;
        const epoch = hash === MockChain.COMMIT_BLOCK ? COMMIT_EPOCH : TIP_EPOCH;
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

test("Send heartbeat keeps the recipient even with a recipient edit left in the advanced form", async ({ page }) => {
  const ownerLock = await secp256k1Lock(OWNER_KEY);
  const recipientLock = await secp256k1Lock(RECIPIENT_KEY);
  const draftLock = await secp256k1Lock(DRAFT_RECIPIENT_KEY);
  const draftAddress = ccc.Address.fromScript(draftLock, new ccc.ClientPublicTestnet()).toString();

  const chain = new MockChain();
  const tranfrLock = ccc.Script.from({
    codeHash: TRANFR_CODE_HASH,
    hashType: "type",
    args: encodeArgs(prefix(ownerLock), prefix(recipientLock), sinceOf(DEADLINE_EPOCH)),
  });
  const policyTxHash = chain.seed(
    ccc.Transaction.from({
      outputs: [
        { lock: tranfrLock, capacity: ccc.fixedPointFrom(200) },
        // The owner's own wallet cell, which authorizes the renewal and pays its fee.
        { lock: ownerLock, capacity: ccc.fixedPointFrom(500) },
      ],
      outputsData: ["0x", "0x"],
    }),
  );

  await chain.install(page);
  await page.addInitScript(
    ([owner, recipient, cells]) => {
      localStorage.setItem("tranfr-demo:ownerKey", JSON.stringify(owner));
      localStorage.setItem("tranfr-demo:recipientKey", JSON.stringify(recipient));
      localStorage.setItem("tranfr-demo:cells", JSON.stringify(cells));
    },
    [OWNER_KEY, RECIPIENT_KEY, [{ txHash: policyTxHash, index: 0, durationEpochs: 200 }]] as const,
  );
  await page.goto("/");

  await page.locator(".tracked-list li").getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.locator(".active-badge")).toHaveText("ACTIVE", { timeout: 30_000 });

  // Leave a different recipient typed into the advanced form, unsubmitted...
  await page.getByRole("button", { name: "Update policy", exact: true }).click();
  await page.getByLabel("New recipient address (optional)").fill(draftAddress);
  // ...then use the primary heartbeat action instead.
  await page.getByRole("button", { name: "Send heartbeat", exact: true }).click();
  await expect(page.locator(".ledger-entry", { hasText: "Renew committed." })).toBeVisible({ timeout: 30_000 });

  expect(chain.submitted).toHaveLength(1);
  const heartbeat = chain.submitted[0];
  const heartbeatArgs = heartbeat.outputs[0].lock.args;
  expect(heartbeat.outputs[0].lock.codeHash).toBe(TRANFR_CODE_HASH);
  expect(recipientPrefixOf(heartbeatArgs)).toBe(prefix(recipientLock));
  expect(recipientPrefixOf(heartbeatArgs)).not.toBe(prefix(draftLock));
  // It is still a real renewal: the deadline moved.
  expect(heartbeatArgs.slice(2 + 80)).not.toBe(tranfrLock.args.slice(2 + 80));

  // Positive control: the advanced form's own Renew button does apply the
  // draft recipient, so the check above can't pass just because the field
  // was never wired up. Renewing re-mounts the dashboard on the new cell,
  // which clears the form, so the draft is entered again.
  await expect(page.locator(".active-badge")).toHaveText("ACTIVE", { timeout: 30_000 });
  await page.getByRole("button", { name: "Update policy", exact: true }).click();
  await page.getByLabel("New recipient address (optional)").fill(draftAddress);
  await page.getByRole("button", { name: "Renew", exact: true }).click();
  await expect(page.locator(".ledger-entry", { hasText: "Renew committed." })).toHaveCount(2, { timeout: 30_000 });

  expect(chain.submitted).toHaveLength(2);
  expect(recipientPrefixOf(chain.submitted[1].outputs[0].lock.args)).toBe(prefix(draftLock));
});
