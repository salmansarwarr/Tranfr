import { test, expect } from "@playwright/test";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import {
  MockChain,
  addressOf,
  connectTestWallet,
  prefix,
  recipientPrefixOf,
  secp256k1Lock,
  testWalletAddresses,
  trackCells,
  tranfrLock,
} from "./fixtures";
import { installTestWallet } from "./test-wallet";

/**
 * UI regression for "Send heartbeat" carrying over a draft recipient from the
 * advanced "Update policy" form (GitHub issue #2). The owner is a wallet
 * connected through the demo's CCC connector; the chain is MockChain.
 */
test("Send heartbeat keeps the recipient even with a recipient edit left in the advanced form", async ({ page }) => {
  const walletKey = secp256k1.utils.randomSecretKey();
  const [owner] = await testWalletAddresses(walletKey);
  const recipient = await secp256k1Lock(`0x${"00".repeat(31)}02`);
  const draft = await secp256k1Lock(`0x${"00".repeat(31)}03`);

  const chain = new MockChain();
  const policy = tranfrLock(owner, recipient);
  // The policy, plus the owner's own wallet cell that authorizes the renewal and pays its fee.
  const policyTx = chain.seed([
    { lock: policy, ckb: 200 },
    { lock: owner, ckb: 500 },
  ]);

  await chain.install(page);
  await installTestWallet(page, walletKey);
  await trackCells(page, [{ txHash: policyTx, index: 0, durationEpochs: 200 }]);
  await page.goto("/");
  await connectTestWallet(page);

  await page.locator(".tracked-list li").getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.locator(".active-badge")).toHaveText("ACTIVE", { timeout: 30_000 });

  // Leave a different recipient typed into the advanced form, unsubmitted...
  await page.getByRole("button", { name: "Update policy", exact: true }).click();
  await page.getByLabel("New recipient address (optional)").fill(addressOf(draft));
  // ...then use the primary heartbeat action instead.
  await page.getByRole("button", { name: "Send heartbeat", exact: true }).click();
  await expect(page.locator(".ledger-entry", { hasText: "Renew committed." })).toBeVisible({ timeout: 30_000 });

  expect(chain.submitted).toHaveLength(1);
  const heartbeatArgs = chain.submitted[0].outputs[0].lock.args;
  expect(recipientPrefixOf(heartbeatArgs)).toBe(prefix(recipient));
  expect(recipientPrefixOf(heartbeatArgs)).not.toBe(prefix(draft));
  // It is still a real renewal: the deadline moved.
  expect(heartbeatArgs.slice(2 + 80)).not.toBe(policy.args.slice(2 + 80));

  // Positive control: the advanced form's own Renew button does apply the
  // draft recipient, so the check above can't pass just because the field
  // was never wired up. Renewing re-mounts the dashboard on the new cell,
  // which clears the form, so the draft is entered again.
  await expect(page.locator(".active-badge")).toHaveText("ACTIVE", { timeout: 30_000 });
  await page.getByRole("button", { name: "Update policy", exact: true }).click();
  await page.getByLabel("New recipient address (optional)").fill(addressOf(draft));
  await page.getByRole("button", { name: "Renew", exact: true }).click();
  await expect(page.locator(".ledger-entry", { hasText: "Renew committed." })).toHaveCount(2, { timeout: 30_000 });

  expect(chain.submitted).toHaveLength(2);
  expect(recipientPrefixOf(chain.submitted[1].outputs[0].lock.args)).toBe(prefix(draft));
});
