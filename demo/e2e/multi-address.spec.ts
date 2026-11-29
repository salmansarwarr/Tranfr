import { test, expect, type Page } from "@playwright/test";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { ccc } from "@ckb-ccc/connector-react";
import {
  MockChain,
  TIP_AFTER_DEADLINE,
  addressOf,
  connectTestWallet,
  secp256k1Lock,
  testWalletAddresses,
  trackCells,
  tranfrLock,
} from "./fixtures";
import { installTestWallet } from "./test-wallet";

/**
 * A wallet that controls several addresses, with the policy naming one that is
 * NOT the wallet's recommended address. CCC's EVM (MetaMask) signer reports
 * three for one account — Omnilock (recommended), legacy Omnilock, PW-lock —
 * so these use the real signer through the demo's connector, with the policy
 * naming the PW-lock address. One test per consumer of the wallet's address
 * set: the balance display (CreateScreen), the eligibility check and the
 * role-default effect (PolicyDashboard), and the identity built from an
 * injected host signer in wallet mode (chain.ts identityFromSigner).
 */

const OTHER_KEY: ccc.Hex = `0x${"00".repeat(31)}09`;

async function openOnlyPolicy(page: Page) {
  await page.locator(".tracked-list li").getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.locator(".active-badge")).toBeVisible({ timeout: 30_000 });
}

test("CreateScreen: the balance covers every address, with the per-address split and the policy-owning address", async ({ page }) => {
  const walletKey = secp256k1.utils.randomSecretKey();
  const [omnilock, , pwLock] = await testWalletAddresses(walletKey);
  const chain = new MockChain();
  chain.seed([
    { lock: omnilock, ckb: 100 },
    { lock: pwLock, ckb: 250 },
  ]);
  await chain.install(page);
  await installTestWallet(page, walletKey);
  await page.goto("/");
  await connectTestWallet(page);

  await expect(page.locator(".wallet-balance")).toHaveText("Balance: 350 CKB across this wallet's 3 addresses");
  // The address shown (and copied) is the one that will own a new policy.
  await expect(page.locator(".wallet-row span.mono[title]")).toHaveAttribute("title", addressOf(omnilock));

  await page.locator(".wallet-addresses summary").click();
  const rows = page.locator(".wallet-addresses li");
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: addressOf(pwLock) })).toContainText("250 CKB");
  await expect(rows.filter({ hasText: addressOf(omnilock) })).toContainText("100 CKB");
  await expect(rows.filter({ hasText: addressOf(omnilock) })).toContainText("owns new policies");
  await expect(rows.filter({ hasText: addressOf(pwLock) })).not.toContainText("owns new policies");
});

test("PolicyDashboard eligibility: a policy owned by the wallet's non-recommended address can be renewed, authorized by that address", async ({ page }) => {
  const walletKey = secp256k1.utils.randomSecretKey();
  const [omnilock, , pwLock] = await testWalletAddresses(walletKey);
  const recipient = await secp256k1Lock(OTHER_KEY);
  const chain = new MockChain();
  const policyTx = chain.seed([
    { lock: tranfrLock(pwLock, recipient), ckb: 200 },
    // Both addresses can pay; only the PW-lock cell can authorize this owner.
    { lock: omnilock, ckb: 500 },
    { lock: pwLock, ckb: 500 },
  ]);
  await chain.install(page);
  await installTestWallet(page, walletKey);
  await trackCells(page, [{ txHash: policyTx, index: 0, durationEpochs: 200 }]);
  await page.goto("/");
  await connectTestWallet(page);
  await openOnlyPolicy(page);

  const ownerCard = page.locator(".account-card", { hasText: "OWNER" });
  await expect(ownerCard.locator(".account-tag")).toHaveText("your wallet (another of its addresses)");
  await expect(ownerCard.locator(".account-tag")).toHaveAttribute("title", addressOf(pwLock));
  await expect(page.getByRole("heading", { name: "Owner controls" })).toBeVisible();
  const heartbeat = page.getByRole("button", { name: "Send heartbeat", exact: true });
  await expect(heartbeat).toBeEnabled();

  await heartbeat.click();
  await expect(page.locator(".ledger-entry", { hasText: "Renew committed." })).toBeVisible({ timeout: 30_000 });
  expect(chain.submitted).toHaveLength(1);
  expect(chain.spendsFrom(chain.submitted[0], pwLock), "renewal must spend a PW-lock (owner) input").toBe(true);
});

test("PolicyDashboard role default: a policy naming the wallet's non-recommended address as recipient opens on the recipient view and claims with it", async ({ page }) => {
  const walletKey = secp256k1.utils.randomSecretKey();
  const [omnilock, , pwLock] = await testWalletAddresses(walletKey);
  const owner = await secp256k1Lock(OTHER_KEY);
  const chain = new MockChain(TIP_AFTER_DEADLINE);
  const policyTx = chain.seed([
    { lock: tranfrLock(owner, pwLock), ckb: 200 },
    { lock: omnilock, ckb: 500 },
    { lock: pwLock, ckb: 500 },
  ]);
  await chain.install(page);
  await installTestWallet(page, walletKey);
  await trackCells(page, [{ txHash: policyTx, index: 0, durationEpochs: 200 }]);
  await page.goto("/");
  await connectTestWallet(page);
  await openOnlyPolicy(page);

  await expect(page.locator(".active-badge")).toHaveText("DEADLINE PASSED", { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Recovery recipient controls" })).toBeVisible();
  await expect(page.getByRole("button", { name: "View as recovery recipient", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const recipientCard = page.locator(".account-card", { hasText: "RECOVERY RECIPIENT" });
  await expect(recipientCard.locator(".account-tag")).toHaveText("your wallet (another of its addresses)");

  await page.getByRole("button", { name: "Attempt claim", exact: true }).click();
  await expect(page.locator(".active-badge")).toHaveText("CLAIMED", { timeout: 30_000 });
  expect(chain.submitted).toHaveLength(1);
  expect(chain.spendsFrom(chain.submitted[0], pwLock), "claim must spend a PW-lock (recipient) input").toBe(true);
});

test("PolicyDashboard: a policy naming none of the wallet's addresses stays watch-only", async ({ page }) => {
  const walletKey = secp256k1.utils.randomSecretKey();
  await testWalletAddresses(walletKey);
  const chain = new MockChain(TIP_AFTER_DEADLINE);
  const policyTx = chain.seed([
    { lock: tranfrLock(await secp256k1Lock(OTHER_KEY), await secp256k1Lock(`0x${"00".repeat(31)}0a`)), ckb: 200 },
  ]);
  await chain.install(page);
  await installTestWallet(page, walletKey);
  await trackCells(page, [{ txHash: policyTx, index: 0, durationEpochs: 200 }]);
  await page.goto("/");
  await connectTestWallet(page);
  await openOnlyPolicy(page);

  await expect(page.getByText("None of your wallet's addresses owns this policy")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send heartbeat", exact: true })).toBeDisabled();
  await expect(page.locator(".account-tag")).toHaveCount(0);
  await page.getByRole("button", { name: "View as recovery recipient", exact: true }).click();
  await expect(page.getByRole("button", { name: "Attempt claim", exact: true })).toBeDisabled();
});

test("wallet mode: an injected host signer's non-recommended address counts for both roles", async ({ page }) => {
  // Two plain secp256k1 locks stand in for one host wallet's two addresses;
  // the mock reports `primary` as recommended and lists `second` after it.
  const primary = await secp256k1Lock(`0x${"00".repeat(31)}0b`);
  const second = await secp256k1Lock(`0x${"00".repeat(31)}0c`);
  const stranger = await secp256k1Lock(OTHER_KEY);
  const chain = new MockChain(TIP_AFTER_DEADLINE);
  const ownedTx = chain.seed([{ lock: tranfrLock(second, stranger), ckb: 200 }]);
  const namedTx = chain.seed([{ lock: tranfrLock(stranger, second), ckb: 200 }]);
  // A claim needs a spendable cell at the recipient address itself; without
  // one the dashboard keeps "Attempt claim" disabled (see the funding test).
  chain.seed([{ lock: second, ckb: 100 }]);
  await chain.install(page);

  const asJs = (script: ccc.Script) =>
    JSON.stringify({ script: { codeHash: script.codeHash, hashType: script.hashType, args: script.args }, address: addressOf(script) });
  await page.addInitScript(`
    (() => {
      const wrap = ({ script, address }) => ({ script, toString: () => address });
      const primary = wrap(${asJs(primary)});
      const second = wrap(${asJs(second)});
      window.__TRANFR_HOST__ = {
        name: "Two-address host",
        signer: {
          getRecommendedAddressObj: async () => primary,
          // \`second\` listed twice: the app must still count it once.
          getAddressObjs: async () => [primary, second, second],
          signTransaction: async (tx) => tx,
        },
      };
    })();
  `);
  await trackCells(page, [
    { txHash: ownedTx, index: 0, durationEpochs: 200 },
    { txHash: namedTx, index: 0, durationEpochs: 200 },
  ]);
  await page.goto("/");

  // The host's addresses reached the identity (chain.ts): both are listed, once each.
  await page.locator(".wallet-addresses summary").click();
  await expect(page.locator(".wallet-addresses li")).toHaveCount(2);

  const rows = page.locator(".tracked-list li");
  await rows.filter({ hasText: ownedTx.slice(0, 10) }).getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Owner controls" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".account-card", { hasText: "OWNER" }).locator(".account-tag")).toHaveText(
    "your wallet (another of its addresses)",
  );
  await expect(page.getByRole("button", { name: "Send heartbeat", exact: true })).toBeEnabled();

  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await rows.filter({ hasText: namedTx.slice(0, 10) }).getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Recovery recipient controls" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Attempt claim", exact: true })).toBeEnabled();
});

test("PolicyDashboard with no wallet connected offers to connect, then recognises the role", async ({ page }) => {
  const walletKey = secp256k1.utils.randomSecretKey();
  const [, , pwLock] = await testWalletAddresses(walletKey);
  const chain = new MockChain();
  // The owner address holds a plain cell, so heartbeat can be authorized once connected
  // (without one the dashboard keeps owner actions disabled behind a funding notice).
  const policyTx = chain.seed([
    { lock: tranfrLock(pwLock, await secp256k1Lock(OTHER_KEY)), ckb: 200 },
    { lock: pwLock, ckb: 100 },
  ]);
  await chain.install(page);
  await installTestWallet(page, walletKey);
  await trackCells(page, [{ txHash: policyTx, index: 0, durationEpochs: 200 }]);
  await page.goto("/");
  await openOnlyPolicy(page);

  await expect(page.getByText("No wallet connected.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send heartbeat", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Connect wallet", exact: true }).click();
  await page.getByText("Tranfr Test Wallet").click();

  await expect(page.locator(".account-card", { hasText: "OWNER" }).locator(".account-tag")).toHaveText(
    "your wallet (another of its addresses)",
    { timeout: 30_000 },
  );
  await expect(page.getByRole("button", { name: "Send heartbeat", exact: true })).toBeEnabled();
});

test("CreateScreen: a wallet funded only on another address still leaves the owner address a plain cell, so the new policy can be renewed", async ({ page }) => {
  const walletKey = secp256k1.utils.randomSecretKey();
  const [omnilock, , pwLock] = await testWalletAddresses(walletKey);
  const recipient = await secp256k1Lock(OTHER_KEY);
  const chain = new MockChain();
  // Every CKB the wallet has is on its PW-lock address; the owner address
  // (the recommended Omnilock one) starts empty.
  chain.seed([{ lock: pwLock, ckb: 1000 }]);
  await chain.install(page);
  await installTestWallet(page, walletKey);
  await page.goto("/");
  await connectTestWallet(page);

  await expect(page.locator(".owner-address-hint")).toContainText("holds no CKB of its own yet");
  // An Omnilock cell occupies 63 CKB (22-byte args), not the 61 of a secp256k1 one.
  const ownerMinCell = ccc.CellOutput.from({ capacity: 0, lock: omnilock }).occupiedSize;
  expect(ownerMinCell).toBe(63);
  await expect(page.locator(".owner-address-hint")).toContainText("at least 63 CKB, the smallest cell");
  await page.locator("#recipient").fill(addressOf(recipient));
  await page.getByRole("button", { name: "Deploy policy → ACTIVE", exact: true }).click();
  await expect(page.locator(".ledger-entry", { hasText: "Tranfr cell created." })).toBeVisible({ timeout: 30_000 });

  expect(chain.submitted).toHaveLength(1);
  const create = chain.submitted[0];
  expect(chain.spendsFrom(create, omnilock), "the funds all came from the PW-lock address").toBe(false);
  const ownerCells = create.outputs.filter(
    (output, i) => output.lock.eq(omnilock) && !output.type && create.outputsData[i] === "0x",
  );
  expect(ownerCells, "a plain cell at the owner address, for later renewals to authorize with").toHaveLength(1);
  expect(ownerCells[0].capacity >= ccc.fixedPointFrom(ownerMinCell)).toBe(true);

  const heartbeat = page.getByRole("button", { name: "Send heartbeat", exact: true });
  await expect(heartbeat).toBeEnabled({ timeout: 30_000 });
  await heartbeat.click();
  await expect(page.locator(".ledger-entry", { hasText: "Renew committed." })).toBeVisible({ timeout: 30_000 });
  expect(chain.submitted).toHaveLength(2);
  expect(chain.spendsFrom(chain.submitted[1], omnilock), "the renewal is authorized by the owner-address cell").toBe(true);
});

test("PolicyDashboard recipient funding: controlling the recipient address isn't enough; the dashboard asks for a cell at that exact address", async ({ page }) => {
  const walletKey = secp256k1.utils.randomSecretKey();
  const [omnilock, , pwLock] = await testWalletAddresses(walletKey);
  const owner = await secp256k1Lock(OTHER_KEY);
  const chain = new MockChain(TIP_AFTER_DEADLINE);
  // The policy names the PW-lock address; the wallet's CKB is all on Omnilock.
  const policyTx = chain.seed([
    { lock: tranfrLock(owner, pwLock), ckb: 200 },
    { lock: omnilock, ckb: 500 },
  ]);
  await chain.install(page);
  await installTestWallet(page, walletKey);
  await trackCells(page, [{ txHash: policyTx, index: 0, durationEpochs: 200 }]);
  await page.goto("/");
  await connectTestWallet(page);
  await openOnlyPolicy(page);

  await expect(page.getByRole("heading", { name: "Recovery recipient controls" })).toBeVisible();
  const notice = page.locator(".recipient-funding");
  await expect(notice).toContainText("Fund the recipient address before claiming.", { timeout: 30_000 });
  await expect(notice).toContainText(addressOf(pwLock));
  await expect(notice).toContainText("Send at least 61 CKB");
  const claim = page.getByRole("button", { name: "Attempt claim", exact: true });
  await expect(claim).toBeDisabled();
  expect(chain.submitted).toHaveLength(0);

  // Funding that exact address makes the claim available.
  chain.seed([{ lock: pwLock, ckb: 100 }]);
  await page.reload();
  await openOnlyPolicy(page);
  await expect(page.locator(".recipient-ready")).toHaveText("Ready to authorize: the recipient address holds 100 CKB.", {
    timeout: 30_000,
  });
  await expect(notice).toHaveCount(0);
  await expect(claim).toBeEnabled();
  await claim.click();
  await expect(page.locator(".active-badge")).toHaveText("CLAIMED", { timeout: 30_000 });
  expect(chain.spendsFrom(chain.submitted[0], pwLock), "the claim is authorized by the newly funded cell").toBe(true);
});
