import { test, expect } from "@playwright/test";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { ccc } from "@ckb-ccc/connector-react";
import {
  MockChain,
  TRANFR_CODE_HASH,
  connectTestWallet,
  prefix,
  secp256k1Lock,
  testWalletAddresses,
  trackCells,
  tranfrLock,
} from "./fixtures";
import { installTestWallet } from "./test-wallet";

async function openOnlyPolicy(page: import("@playwright/test").Page) {
  await page.goto("/");
  await connectTestWallet(page);
  await page.locator(".tracked-list li").getByRole("button", { name: "Open", exact: true }).click();
}

/**
 * Without an explicit delay the SDK renews for the cell's own period, never
 * less than 540 epochs. A test policy tracked with a 1-epoch period used to
 * keep showing "1 epochs" after a heartbeat that had set ~540.
 */
test("a heartbeat records the period it actually set, and says it never renews for less than 540 epochs", async ({ page }) => {
  const walletKey = secp256k1.utils.randomSecretKey();
  const [owner] = await testWalletAddresses(walletKey);
  const recipient = await secp256k1Lock(`0x${"00".repeat(31)}02`);

  const chain = new MockChain();
  const policyTx = chain.seed([
    { lock: tranfrLock(owner, recipient), ckb: 200 },
    { lock: owner, ckb: 500 },
  ]);
  await chain.install(page);
  await installTestWallet(page, walletKey);
  await trackCells(page, [{ txHash: policyTx, index: 0, durationEpochs: 1 }]);
  await openOnlyPolicy(page);

  await expect(page.locator(".active-badge")).toHaveText("ACTIVE", { timeout: 30_000 });
  await expect(page.locator(".heartbeat-period")).toContainText("never less than 540");
  await page.getByRole("button", { name: "Send heartbeat", exact: true }).click();
  await expect(page.locator(".ledger-entry", { hasText: "Renew committed." })).toBeVisible({ timeout: 30_000 });

  // MockChain's tip is epoch 1000; the renewal set 1000 + 540.
  await expect(page.locator(".policy-details")).toContainText("Period: 540 epochs", { timeout: 30_000 });
});

test("an owner address with no plain cell gets a funding notice, and owner actions stay disabled", async ({ page }) => {
  const walletKey = secp256k1.utils.randomSecretKey();
  const [owner, other] = await testWalletAddresses(walletKey);
  const recipient = await secp256k1Lock(`0x${"00".repeat(31)}02`);

  const chain = new MockChain();
  // The wallet's CKB is on another of its addresses; the owner address holds nothing.
  const policyTx = chain.seed([
    { lock: tranfrLock(owner, recipient), ckb: 200 },
    { lock: other, ckb: 500 },
  ]);
  await chain.install(page);
  await installTestWallet(page, walletKey);
  await trackCells(page, [{ txHash: policyTx, index: 0 }]);
  await openOnlyPolicy(page);

  await expect(page.locator(".owner-funding")).toContainText("Fund the owner address", { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Send heartbeat", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Reclaim assets", exact: true })).toBeDisabled();
});

test("a policy whose deadline isn't an absolute epoch says the recipient can never claim, with no countdown", async ({ page }) => {
  const walletKey = secp256k1.utils.randomSecretKey();
  const [owner] = await testWalletAddresses(walletKey);
  const recipient = await secp256k1Lock(`0x${"00".repeat(31)}02`);

  // Absolute block-number deadline (top byte 0x00): structurally valid args, never claimable.
  const deadline = new Uint8Array(8);
  new DataView(deadline.buffer).setBigUint64(0, 1_000n, true);
  const malformed = ccc.Script.from({
    codeHash: TRANFR_CODE_HASH,
    hashType: "type",
    args: ccc.hexFrom(ccc.bytesConcat(ccc.bytesFrom(prefix(owner)), ccc.bytesFrom(prefix(recipient)), deadline)),
  });

  const chain = new MockChain();
  const policyTx = chain.seed([
    { lock: malformed, ckb: 200 },
    { lock: owner, ckb: 500 },
  ]);
  await chain.install(page);
  await installTestWallet(page, walletKey);
  await trackCells(page, [{ txHash: policyTx, index: 0 }]);
  await openOnlyPolicy(page);

  await expect(page.locator(".active-badge")).toHaveText("NO VALID DEADLINE", { timeout: 30_000 });
  await expect(page.locator(".invalid-deadline")).toContainText("The recipient can never claim this policy.");
  await expect(page.locator(".countdown-cell strong").first()).toHaveText("--");
  // The owner path is unaffected.
  await expect(page.getByRole("button", { name: "Reclaim assets", exact: true })).toBeEnabled();
});
