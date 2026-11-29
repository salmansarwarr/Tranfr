import { test, expect, type Page } from "@playwright/test";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { ccc } from "@ckb-ccc/connector-react";
import {
  MockChain,
  TIP_AFTER_DEADLINE,
  connectTestWallet,
  secp256k1Lock,
  testWalletAddresses,
  trackCells,
  tranfrLock,
} from "./fixtures";
import { installTestWallet } from "./test-wallet";

/**
 * What the dashboard shows once a policy's cell is gone. Spent by this page's
 * own claim or reclaim: a CLAIMED / SPENT outcome with the transaction link.
 * Spent by anything else: a neutral "already spent" message. Neither shows
 * the red load error or the LOADING badge; an out point that was never on
 * chain still does.
 */

const OTHER_KEY: ccc.Hex = `0x${"00".repeat(31)}09`;

async function openOnlyPolicy(page: Page) {
  await page.locator(".tracked-list li").getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.locator(".active-badge")).toBeVisible({ timeout: 30_000 });
}

async function expectNoErrorOrLoading(page: Page) {
  await expect(page.locator(".error")).toHaveCount(0);
  await expect(page.locator(".active-badge")).not.toHaveText("LOADING");
  await expect(page.getByText("No live Tranfr cell")).toHaveCount(0);
}

test("a claim sent from this page shows CLAIMED with the claim transaction, and keeps it with the tracked cell", async ({ page }) => {
  const walletKey = secp256k1.utils.randomSecretKey();
  const [recipient] = await testWalletAddresses(walletKey);
  const chain = new MockChain(TIP_AFTER_DEADLINE);
  const policyTx = chain.seed([
    { lock: tranfrLock(await secp256k1Lock(OTHER_KEY), recipient), ckb: 200 },
    { lock: recipient, ckb: 100 },
  ]);
  await chain.install(page);
  await installTestWallet(page, walletKey);
  await trackCells(page, [{ txHash: policyTx, index: 0, durationEpochs: 200 }]);
  await page.goto("/");
  await connectTestWallet(page);
  await openOnlyPolicy(page);

  await page.getByRole("button", { name: "Attempt claim", exact: true }).click();
  await expect(page.locator(".active-badge")).toHaveText("CLAIMED", { timeout: 30_000 });
  expect(chain.submitted).toHaveLength(1);
  const claimHash = chain.submitted[0].hash();
  const outcome = page.locator(".spent-outcome");
  await expect(outcome.getByRole("heading", { name: "Claimed" })).toBeVisible();
  await expect(outcome).toContainText("200 CKB moved out of the policy");
  await expect(outcome.getByRole("link")).toHaveAttribute("href", new RegExp(`/transaction/${claimHash}$`));
  await expect(page.locator(".lifecycle .current-step")).toHaveText("CLAIMED");
  await expectNoErrorOrLoading(page);

  // The outcome is stored with the tracked cell (so it survives a reload)
  // and shows in the policy list; reopening it shows the outcome again.
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("tranfr-demo:cells") ?? "[]"));
  expect(stored).toEqual([
    expect.objectContaining({ txHash: policyTx, index: 0, spent: { by: "claim", txHash: claimHash, ckb: "200" } }),
  ]);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(page.locator(".tracked-list li")).toContainText("claimed");
  await openOnlyPolicy(page);
  await expect(page.locator(".active-badge")).toHaveText("CLAIMED");
  await expect(page.locator(".spent-outcome").getByRole("link")).toHaveAttribute(
    "href",
    new RegExp(`/transaction/${claimHash}$`),
  );
  await expectNoErrorOrLoading(page);
});

test("a reclaim sent from this page shows SPENT with the reclaim transaction", async ({ page }) => {
  const walletKey = secp256k1.utils.randomSecretKey();
  const [owner] = await testWalletAddresses(walletKey);
  const chain = new MockChain();
  const policyTx = chain.seed([
    { lock: tranfrLock(owner, await secp256k1Lock(OTHER_KEY)), ckb: 200 },
    { lock: owner, ckb: 100 },
  ]);
  await chain.install(page);
  await installTestWallet(page, walletKey);
  await trackCells(page, [{ txHash: policyTx, index: 0, durationEpochs: 200 }]);
  await page.goto("/");
  await connectTestWallet(page);
  await openOnlyPolicy(page);

  await page.getByRole("button", { name: "Reclaim assets", exact: true }).click();
  await expect(page.locator(".active-badge")).toHaveText("SPENT", { timeout: 30_000 });
  expect(chain.submitted).toHaveLength(1);
  const outcome = page.locator(".spent-outcome");
  await expect(outcome.getByRole("heading", { name: "Spent: reclaimed by the owner" })).toBeVisible();
  await expect(outcome.getByRole("link")).toHaveAttribute(
    "href",
    new RegExp(`/transaction/${chain.submitted[0].hash()}$`),
  );
  await expectNoErrorOrLoading(page);
});

test("a cell spent elsewhere shows a neutral 'already spent' message, not an error", async ({ page }) => {
  const walletKey = secp256k1.utils.randomSecretKey();
  const [recipient] = await testWalletAddresses(walletKey);
  const chain = new MockChain(TIP_AFTER_DEADLINE);
  const policyTx = chain.seed([{ lock: tranfrLock(await secp256k1Lock(OTHER_KEY), recipient), ckb: 200 }]);
  // Spent by someone else (say, the owner reclaiming from their own browser):
  // the creating transaction stays committed, the cell is no longer live.
  chain.live.delete(`${policyTx}:0`);
  await chain.install(page);
  await installTestWallet(page, walletKey);
  await trackCells(page, [{ txHash: policyTx, index: 0 }]);
  await page.goto("/");
  await connectTestWallet(page);
  await openOnlyPolicy(page);

  await expect(page.locator(".active-badge")).toHaveText("SPENT", { timeout: 30_000 });
  await expect(page.locator(".spent-outcome").getByRole("heading", { name: "Already spent" })).toBeVisible();
  await expect(page.locator(".spent-outcome").getByRole("link")).toHaveCount(0);
  await expectNoErrorOrLoading(page);
  expect(chain.submitted).toHaveLength(0);
});

test("an out point that was never on chain still shows the load error", async ({ page }) => {
  const chain = new MockChain();
  await chain.install(page);
  await trackCells(page, [{ txHash: `0x${"ab".repeat(32)}`, index: 0 }]);
  await page.goto("/");
  await openOnlyPolicy(page);

  await expect(page.locator(".error")).toContainText("No live Tranfr cell", { timeout: 30_000 });
  await expect(page.locator(".spent-outcome")).toHaveCount(0);
});
