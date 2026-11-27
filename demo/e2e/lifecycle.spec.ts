import { test, expect, type Browser, type BrowserContext, type Page, type Locator } from "@playwright/test";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { ccc } from "@ckb-ccc/connector-react";
import fs from "node:fs";
import path from "node:path";
import { installTestWallet } from "./test-wallet";
import { testWalletAddresses } from "./fixtures";

/**
 * Click-through of the demo against CKB testnet with two wallets, one per role,
 * each connected through the demo's CCC connector in its own browser context
 * (as two people would use it). Two phases:
 *
 *   E2E_DIR=<dir> FUNDER_KEYS=<keys.json> PHASE=start  npx playwright test e2e/lifecycle.spec.ts
 *   E2E_DIR=<dir>                         PHASE=finish npx playwright test e2e/lifecycle.spec.ts
 *
 *   E2E_DIR=<dir> FUNDER_KEYS=<keys.json> PHASE=owner-funding npx playwright test e2e/lifecycle.spec.ts
 *
 * `owner-funding` (standalone, no waiting): a fresh wallet funded only on its
 * PW-lock address — not the recommended Omnilock address that owns new
 * policies — creates a policy, then renews and reclaims it. It checks on
 * chain that create() left a plain change cell at the owner address and that
 * the renewal and reclaim spend owner-address inputs.
 *
 * `start`: the owner's wallet creates cells A, B and C naming the recipient
 * wallet's address, with a 1-epoch deadline, renews A and reclaims C; the
 * recipient's wallet tracks A and sees its claim button disabled. `finish`
 * polls the chain until A and B are claimable, then opens both wallets: the
 * recipient claims A and the owner reclaims B.
 *
 * The wallets are EIP-6963 test wallets (test-wallet.ts): CCC drives them
 * exactly as it drives MetaMask, so each role's address is an Omnilock
 * address and authorizes through Omnilock, not secp256k1_blake160.
 *
 * E2E_DIR receives both wallets' keys, browser storage, screenshots, and a
 * JSON log of every transaction. Keep it out of the repo. FUNDER_KEYS holds a
 * funded testnet key used only to top up the two wallets, standing in for the
 * faucet.
 */

const DIR = process.env.E2E_DIR!;
const PHASE = process.env.PHASE;
const EXPLORER = "https://pudge.explorer.nervos.org/transaction/";
const LOG = () => path.join(DIR, "e2e-log.json");
const KEYS = () => path.join(DIR, "wallet-keys.json");
const STORAGE = (role: Role) => path.join(DIR, `storage-${role}.json`);

type Role = "owner" | "recipient";

interface E2ELog {
  addresses: Record<string, string>;
  cells: Record<string, string>;
  steps: { step: string; at: string; txHash?: string; explorer?: string; note?: string }[];
}

function loadLog(): E2ELog {
  return fs.existsSync(LOG()) ? JSON.parse(fs.readFileSync(LOG(), "utf8")) : { addresses: {}, cells: {}, steps: [] };
}

function record(log: E2ELog, step: string, txHash?: string, note?: string) {
  log.steps.push({ step, at: new Date().toISOString(), txHash, explorer: txHash && EXPLORER + txHash, note });
  fs.writeFileSync(LOG(), JSON.stringify(log, null, 2));
  console.log(`${step}${txHash ? ` ${txHash}` : ""}${note ? ` (${note})` : ""}`);
}

async function shot(page: Page, name: string) {
  await page.screenshot({ path: path.join(DIR, `${name}.png`), fullPage: true });
}

/** Mirrors the app's shortHex() so tracked policies can be found by their label. */
function short(hex: string, chars = 8): string {
  return hex.length <= chars * 2 + 2 ? hex : `${hex.slice(0, chars + 2)}…${hex.slice(-chars)}`;
}

/** Waits for a new activity-ledger entry with `message` and returns the tx hash it links to. */
async function awaitActivity(page: Page, message: string, timeout = 300_000): Promise<string> {
  const entry = page.locator(".ledger-entry", { hasText: message }).first();
  await expect(entry).toBeVisible({ timeout });
  const href = await entry.locator("a").getAttribute("href");
  return href!.slice(href!.lastIndexOf("/") + 1);
}

/**
 * The most recent transaction touching `address`'s lock. Spending a Tranfr
 * cell (reclaim/claim) also untracks it, which navigates away in the same
 * render as the completion ledger entry is added — so that entry is never
 * painted for this test to wait on. Reading the chain is independent of that.
 */
async function latestTxTo(address: string): Promise<string> {
  const client = new ccc.ClientPublicTestnet();
  const script = (await ccc.Address.fromString(address, client)).script;
  for await (const tx of client.findTransactions({ script, scriptType: "lock", scriptSearchMode: "exact" }, "desc", 1)) {
    return tx.txHash;
  }
  throw new Error(`No transactions found for ${address}`);
}

/**
 * Waits, from Node, until the chain's tip reaches a Tranfr cell's deadline.
 * Waiting in Node rather than in an open page matters: a page left open for
 * hours can be reset under the test (on a machine that sleeps, the dev
 * server's live-reload client reloads it when the network drops — see
 * docs/evidence/demo-long-open-page-diagnostic.txt), so the pages are only
 * opened once there's nothing left to wait for.
 */
async function waitUntilClaimable(txHash: string) {
  const client = new ccc.ClientPublicTestnet();
  const cell = await client.getCellLive({ txHash, index: 0 }, false);
  if (!cell) throw new Error(`${txHash}:0 is not live`);
  let since = 0n;
  ccc
    .bytesFrom(cell.cellOutput.lock.args)
    .slice(40, 48)
    .reverse()
    .forEach((byte) => (since = (since << 8n) | BigInt(byte)));
  const deadline = ccc.Epoch.fromNum(since & 0x00ff_ffff_ffff_ffffn);
  for (;;) {
    const tip = (await client.getTipHeader()).epoch;
    if (!tip.lt(deadline)) return;
    console.log(`${new Date().toISOString()} waiting for ${short(txHash)}: tip ${tip.integer}+${tip.numerator}/${tip.denominator}, deadline ${deadline.integer}+${deadline.numerator}/${deadline.denominator}`);
    await new Promise((resolve) => setTimeout(resolve, 60_000));
  }
}

function trackedRow(page: Page, txHash: string): Locator {
  return page.locator(".tracked-list li", { hasText: short(txHash) });
}

async function resetToCreate(page: Page) {
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(page.locator(".create-policy-form")).toBeVisible();
}

async function openPolicy(page: Page, txHash: string) {
  await trackedRow(page, txHash).getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.locator(".active-badge")).toBeVisible({ timeout: 120_000 });
}

/** Tracks a policy by out point from the create screen, as a recipient given its tx hash would. */
async function trackPolicy(page: Page, txHash: string) {
  await page.getByLabel("Transaction hash").fill(txHash);
  await page.getByLabel("Output index").fill("0");
  await page.getByRole("button", { name: "Track", exact: true }).click();
  await expect(page.locator(".active-badge")).toBeVisible({ timeout: 120_000 });
}

async function fundAddress(address: string, ckb: number) {
  const keys = JSON.parse(fs.readFileSync(process.env.FUNDER_KEYS!, "utf8"));
  const client = new ccc.ClientPublicTestnet();
  const funder = new ccc.SignerCkbPrivateKey(client, keys.funder.privateKey);
  const to = await ccc.Address.fromString(address, client);
  const tx = ccc.Transaction.from({ outputs: [{ lock: to.script, capacity: ccc.fixedPointFrom(ckb) }] });
  await tx.completeInputsByCapacity(funder);
  await tx.completeFeeBy(funder);
  const txHash = await funder.sendTransaction(tx);
  await client.waitTransaction(txHash, 0, 300_000);
  return txHash;
}

async function connect(page: Page) {
  const connectButton = page.getByRole("button", { name: "Connect wallet", exact: true });
  // CCC remembers the connection across reloads; connect only if it didn't.
  if (await connectButton.isVisible()) {
    await connectButton.click();
    await page.getByText("Tranfr Test Wallet").click();
  }
  const wallet = page.locator(".wallet-row");
  await expect(wallet.getByRole("button", { name: "Disconnect", exact: true })).toBeVisible({ timeout: 60_000 });
  return wallet;
}

/** One role's browser: its own context, its own test wallet, connected. */
async function openWallet(browser: Browser, role: Role, key: Uint8Array, storage?: string) {
  const context = await browser.newContext(storage ? { storageState: storage } : {});
  const page = await context.newPage();
  page.on("pageerror", (err) => console.log(`${role} page error:`, err.message));
  await installTestWallet(page, key);
  await page.goto("/");
  const wallet = await connect(page);
  const address = (await wallet.locator("span.mono[title]").getAttribute("title"))!;
  return { context, page, address };
}

async function persist(context: BrowserContext, role: Role) {
  await context.storageState({ path: STORAGE(role) });
  fs.chmodSync(STORAGE(role), 0o600);
}

function loadKeys(): Record<Role, Uint8Array> {
  const raw = JSON.parse(fs.readFileSync(KEYS(), "utf8"));
  return { owner: ccc.bytesFrom(raw.owner), recipient: ccc.bytesFrom(raw.recipient) };
}

test("start: two wallets, create A/B/C, renew A, reclaim C", async ({ browser }) => {
  test.skip(PHASE !== "start", "run with PHASE=start");
  test.setTimeout(60 * 60_000);
  fs.mkdirSync(DIR, { recursive: true });
  if (fs.existsSync(LOG())) throw new Error(`${LOG()} exists; use a fresh E2E_DIR`);

  const keys: Record<Role, Uint8Array> = {
    owner: secp256k1.utils.randomSecretKey(),
    recipient: secp256k1.utils.randomSecretKey(),
  };
  fs.writeFileSync(KEYS(), JSON.stringify({ owner: ccc.hexFrom(keys.owner), recipient: ccc.hexFrom(keys.recipient) }), {
    mode: 0o600,
  });
  const log = loadLog();

  // 1. Each person connects their own wallet; the funder stands in for the faucet.
  const owner = await openWallet(browser, "owner", keys.owner);
  const recipient = await openWallet(browser, "recipient", keys.recipient);
  log.addresses = { owner: owner.address, recipient: recipient.address };
  // The owner's wallet pays for three 200 CKB cells; each wallet also needs a
  // cell of its own to authorize its spends (docs/security-model.md).
  record(log, "fund owner wallet (setup, not part of the demo)", await fundAddress(owner.address, 1000));
  record(log, "fund recipient wallet (setup, not part of the demo)", await fundAddress(recipient.address, 200));
  await owner.page.reload();
  await connect(owner.page);
  await expect(owner.page.locator(".wallet-balance")).toContainText("1,000 CKB", { timeout: 120_000 });
  await persist(owner.context, "owner");
  await persist(recipient.context, "recipient");
  await shot(owner.page, "01-owner-wallet");
  await shot(recipient.page, "01-recipient-wallet");

  // 2. The owner creates A, B, C naming the recipient's address, each with a 1-epoch deadline.
  for (const name of ["A", "B", "C"]) {
    await owner.page.getByLabel("Enter recipient address").fill(recipient.address);
    await owner.page.getByLabel("Amount to protect (CKB)").fill("200");
    await owner.page.getByRole("button", { name: "Use 1", exact: true }).click();
    await owner.page.getByRole("button", { name: "Deploy policy → ACTIVE", exact: true }).click();
    await expect(owner.page.locator(".active-badge")).toHaveText("ACTIVE", { timeout: 300_000 });
    const txHash = await awaitActivity(owner.page, "Tranfr cell created.");
    log.cells[name] = txHash;
    record(log, `create ${name} (owner's wallet)`, txHash);
    await persist(owner.context, "owner");
    await shot(owner.page, `02-owner-dashboard-${name}`);
    await resetToCreate(owner.page);
  }

  // 3. The recipient tracks A by its tx hash; before the deadline they can't claim.
  await trackPolicy(recipient.page, log.cells.A);
  await expect(recipient.page.getByRole("heading", { name: "Recovery recipient controls" })).toBeVisible();
  await expect(recipient.page.getByRole("button", { name: "Attempt claim", exact: true })).toBeDisabled();
  record(log, "recipient's wallet opens A before the deadline: claim disabled", undefined, "recipient view chosen automatically");
  await shot(recipient.page, "03-recipient-before-deadline");
  await persist(recipient.context, "recipient");

  // 4. The owner renews A with an explicit 1-epoch delay.
  await openPolicy(owner.page, log.cells.A);
  await owner.page.getByRole("button", { name: "Update policy", exact: true }).click();
  await owner.page.getByLabel("New delay (epochs, optional)").fill("1");
  await owner.page.getByRole("button", { name: "Renew", exact: true }).click();
  const renewHash = await awaitActivity(owner.page, "Renew committed.");
  log.cells.A = renewHash;
  record(log, "renew A (owner's wallet, Renew button)", renewHash);
  await persist(owner.context, "owner");
  await expect(owner.page.locator(".active-badge")).toHaveText("ACTIVE", { timeout: 120_000 });
  await resetToCreate(owner.page);

  // 5. The owner reclaims C before its deadline. Spending untracks it, which returns to the create screen.
  await openPolicy(owner.page, log.cells.C);
  await owner.page.getByRole("button", { name: "Reclaim assets", exact: true }).click();
  await expect(owner.page.locator(".create-policy-form")).toBeVisible({ timeout: 300_000 });
  await expect(trackedRow(owner.page, log.cells.C)).toHaveCount(0);
  record(log, "owner reclaims C before deadline (owner's wallet)", await latestTxTo(owner.address));
  delete log.cells.C;
  fs.writeFileSync(LOG(), JSON.stringify(log, null, 2));
  await shot(owner.page, "04-owner-after-renew-and-reclaim");

  await persist(owner.context, "owner");
  await owner.context.close();
  await recipient.context.close();
});

test("finish: the recipient's wallet claims A, the owner's wallet reclaims B, after the deadline", async ({ browser }) => {
  test.skip(PHASE !== "finish", "run with PHASE=finish");
  test.setTimeout(9 * 60 * 60_000);
  const log = loadLog();
  const keys = loadKeys();
  await waitUntilClaimable(log.cells.A);
  await waitUntilClaimable(log.cells.B);
  const owner = await openWallet(browser, "owner", keys.owner, STORAGE("owner"));
  const recipient = await openWallet(browser, "recipient", keys.recipient, STORAGE("recipient"));
  expect(owner.address).toBe(log.addresses.owner);
  expect(recipient.address).toBe(log.addresses.recipient);

  // A was renewed after the recipient tracked it, so they track its new out point.
  await trackPolicy(recipient.page, log.cells.A);
  // The chain is already past the deadline, so the app's own badge must say so promptly.
  await expect(recipient.page.locator(".active-badge.deadline-badge")).toHaveText("DEADLINE PASSED", {
    timeout: 120_000,
  });
  await shot(recipient.page, "05-recipient-claimable");

  await recipient.page.getByRole("button", { name: "Attempt claim", exact: true }).click();
  await expect(recipient.page.locator(".create-policy-form")).toBeVisible({ timeout: 300_000 });
  const claimHash = await latestTxTo(recipient.address);
  record(log, "recipient claims A after deadline (recipient's wallet)", claimHash);

  await openPolicy(owner.page, log.cells.B);
  await expect(owner.page.locator(".active-badge.deadline-badge")).toHaveText("DEADLINE PASSED", { timeout: 120_000 });
  await owner.page.getByRole("button", { name: "Reclaim assets", exact: true }).click();
  await expect(owner.page.locator(".create-policy-form")).toBeVisible({ timeout: 300_000 });
  await expect(trackedRow(owner.page, log.cells.B)).toHaveCount(0);
  record(log, "owner reclaims B after deadline (owner's wallet)", await latestTxTo(owner.address));
  await shot(owner.page, "06-owner-done");

  // Independent check from the chain: the claim paid the recipient's wallet.
  const client = new ccc.ClientPublicTestnet();
  const claim = await client.getTransaction(claimHash);
  const recipientScript = (await ccc.Address.fromString(log.addresses.recipient, client)).script;
  expect(claim?.status).toBe("committed");
  expect(claim!.transaction.outputs[0].lock.eq(recipientScript)).toBe(true);
  record(
    log,
    "chain check: claim output pays the recipient's wallet",
    undefined,
    `${ccc.fixedPointToString(claim!.transaction.outputs[0].capacity)} CKB to ${log.addresses.recipient}`,
  );
  await owner.context.close();
  await recipient.context.close();
});

test("owner-funding: a wallet funded only on another address creates, renews and reclaims", async ({ browser }) => {
  test.skip(PHASE !== "owner-funding", "run with PHASE=owner-funding");
  test.setTimeout(60 * 60_000);
  fs.mkdirSync(DIR, { recursive: true });
  if (fs.existsSync(LOG())) throw new Error(`${LOG()} exists; use a fresh E2E_DIR`);
  const key = secp256k1.utils.randomSecretKey();
  fs.writeFileSync(KEYS(), JSON.stringify({ owner: ccc.hexFrom(key) }), { mode: 0o600 });
  const log = loadLog();
  const client = new ccc.ClientPublicTestnet();
  const [omnilock, , pwLock] = await testWalletAddresses(key);
  const pwAddress = ccc.Address.fromScript(pwLock, client).toString();
  // Any address works as recipient here; nobody claims.
  const recipient = ccc.Address.fromScript(
    (await new ccc.SignerCkbPrivateKey(client, secp256k1.utils.randomSecretKey()).getAddressObjSecp256k1()).script,
    client,
  ).toString();

  const owner = await openWallet(browser, "owner", key);
  expect(owner.address, "the owner address is the wallet's recommended (Omnilock) one").toBe(
    ccc.Address.fromScript(omnilock, client).toString(),
  );
  log.addresses = { owner: owner.address, ownerPwLock: pwAddress, recipient };
  record(log, "fund ONLY the wallet's PW-lock address (setup)", await fundAddress(pwAddress, 500));
  expect(await client.getBalanceSingle(omnilock), "owner address starts empty").toBe(0n);
  await owner.page.reload();
  await connect(owner.page);
  await expect(owner.page.locator(".wallet-balance")).toContainText("500 CKB", { timeout: 120_000 });
  await expect(owner.page.locator(".owner-address-hint")).toContainText("at least 63 CKB", { timeout: 60_000 });
  await shot(owner.page, "of-01-owner-address-empty");

  await owner.page.getByLabel("Enter recipient address").fill(recipient);
  await owner.page.getByLabel("Amount to protect (CKB)").fill("200");
  await owner.page.getByRole("button", { name: "Deploy policy → ACTIVE", exact: true }).click();
  const createHash = await awaitActivity(owner.page, "Tranfr cell created.");
  record(log, "create (owner's wallet, funds from PW-lock only)", createHash);
  const create = (await client.getTransaction(createHash))!.transaction;
  const inputLocks = await Promise.all(
    create.inputs.map(async (input) => (await client.getCell(input.previousOutput))!.cellOutput.lock),
  );
  expect(inputLocks.every((lock) => lock.eq(pwLock)), "every create input is from the PW-lock address").toBe(true);
  const change = create.outputs.findIndex((o, i) => o.lock.eq(omnilock) && !o.type && create.outputsData[i] === "0x");
  expect(change, "create leaves a plain cell at the owner address").toBeGreaterThanOrEqual(0);
  expect(create.outputs[change].capacity >= ccc.fixedPointFrom(63)).toBe(true);
  record(
    log,
    "chain check: create's change cell is at the owner address",
    undefined,
    `${ccc.fixedPointToString(create.outputs[change].capacity)} CKB at output ${change}`,
  );
  await shot(owner.page, "of-02-created");

  await owner.page.getByRole("button", { name: "Send heartbeat", exact: true }).click();
  const renewHash = await awaitActivity(owner.page, "Renew committed.");
  record(log, "renew (owner's wallet, Send heartbeat)", renewHash);
  const renew = (await client.getTransaction(renewHash))!.transaction;
  const renewInputLocks = await Promise.all(
    renew.inputs.map(async (input) => (await client.getCell(input.previousOutput))!.cellOutput.lock),
  );
  expect(renewInputLocks.some((lock) => lock.eq(omnilock)), "renewal is authorized by an owner-address input").toBe(true);
  await expect(owner.page.locator(".active-badge")).toHaveText("ACTIVE", { timeout: 120_000 });

  await owner.page.getByRole("button", { name: "Reclaim assets", exact: true }).click();
  await expect(owner.page.locator(".create-policy-form")).toBeVisible({ timeout: 300_000 });
  const reclaimHash = await latestTxTo(owner.address);
  record(log, "reclaim (owner's wallet)", reclaimHash);
  const reclaim = (await client.getTransaction(reclaimHash))!.transaction;
  const reclaimInputLocks = await Promise.all(
    reclaim.inputs.map(async (input) => (await client.getCell(input.previousOutput))!.cellOutput.lock),
  );
  expect(reclaimInputLocks.some((lock) => lock.eq(omnilock)), "reclaim is authorized by an owner-address input").toBe(true);
  expect(reclaim.inputs.some((input) => input.previousOutput.txHash === renewHash)).toBe(true);
  await shot(owner.page, "of-03-reclaimed");
  await owner.context.close();
});
