import { ReactNode, useEffect, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { DEFAULT_DURATION_EPOCHS } from "../../../sdk/src/index.js";
import { Identity, client, errorMessage, formatCkb, scriptFromAddress, shortHex, tranfr } from "../chain";
import type { LegacyKey } from "../App";
import { HostAccount } from "../host";
import { TrackedCell, cellKey } from "../types";
import { BrandLockup } from "./BrandLockup";

// The chain's minimum for a Tranfr cell is its own occupied capacity, 89 CKB
// (8 capacity + 32 code hash + 1 hash type + 48 args; the SDK enforces it).
// Fees never come out of the cell: every renew, reclaim and claim pays from
// the acting role's own input. So 120 CKB is this demo's choice, not a chain
// rule: it keeps a protected amount visibly above the cell's own storage
// cost, so a trial policy protects something beyond the cell itself.
const MIN_CAPACITY_CKB = 120;

interface CreateScreenProps {
  /** The connected wallet (or injected host signer), with every address it controls. */
  account?: Identity;
  /** Why the account couldn't be read, if it couldn't. */
  accountError?: string;
  /** Bumped by the app's refresh timer; balances re-read on each tick. */
  refreshToken: number;
  /** Keys an earlier version of the demo generated and left in this browser. */
  legacyKeys: LegacyKey[];
  onDeleteLegacyKeys: () => void;
  cells: TrackedCell[];
  /** Embedded in a wallet: no connect step when a host injected its signer (see host.ts). */
  walletMode: boolean;
  host?: HostAccount;
  live: boolean;
  chainLine: ReactNode;
  onTrack: (cell: TrackedCell) => void;
  onUntrack: (cell: TrackedCell) => void;
  onOpen: (cell: TrackedCell) => void;
  onCreated: (txHash: ccc.Hex, durationEpochs: number) => void;
  onLog: (message: string, txHash?: string) => void;
}

/**
 * The prototype's "Create recovery policy" screen. The signed-in account —
 * a host wallet's signer, or a wallet connected through CCC — owns and funds
 * the policy; the recipient is named by address and later claims by
 * connecting their own wallet.
 */
export function CreateScreen(props: CreateScreenProps) {
  const { account, accountError, refreshToken, legacyKeys, cells, walletMode, host, live, chainLine } = props;
  const { open, disconnect, wallet } = ccc.useCcc();
  // Per address, in `account.addresses` order, kept with the account they were
  // read for: a render can pair a new account with the previous one's values
  // until the effect below has run, and those must not be shown.
  const [balances, setBalances] = useState<{ account: Identity; values: bigint[] }>();
  const [revealLegacy, setRevealLegacy] = useState(false);
  const [recipientAddress, setRecipientAddress] = useState("");
  const [capacity, setCapacity] = useState("200");
  const [duration, setDuration] = useState(DEFAULT_DURATION_EPOCHS.toString());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [loadTxHash, setLoadTxHash] = useState("");
  const [loadIndex, setLoadIndex] = useState("0");

  useEffect(() => {
    if (copyState !== "copied") return;
    const timer = setTimeout(() => setCopyState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [copyState]);

  async function copyAddress(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  useEffect(() => {
    let cancelled = false;
    if (!account) return;
    Promise.all(account.addresses.map((a) => client.getBalanceSingle(a.script)))
      .then((values) => !cancelled && setBalances({ account, values }))
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [account, busy, refreshToken]);

  const current = balances && balances.account === account ? balances.values : undefined;
  const totalBalance = current?.reduce((sum, value) => sum + value, 0n);
  const addressCount = account?.addresses.length ?? 0;
  const ownerAddress = account?.primary.address;
  // Renew and reclaim need a plain cell (no type script, empty data) at the
  // owner address itself; funds on the wallet's other addresses only pay fees.
  // create() sends its change there, so a new policy always leaves one, but
  // say so when that address is empty now (balances count plain cells only).
  const ownerAddressEmpty = current !== undefined && current[0] === 0n && (totalBalance ?? 0n) > 0n;
  // The change cell create() leaves there is at least the smallest cell that lock can hold.
  const ownerMinCellCkb = account ? ccc.CellOutput.from({ capacity: 0, lock: account.primary.script }).occupiedSize : 0;

  const capacityNumber = Number(capacity);
  const durationNumber = Number(duration);
  const inputError =
    !Number.isFinite(capacityNumber) || capacityNumber < MIN_CAPACITY_CKB
      ? `Amount must be at least ${MIN_CAPACITY_CKB} CKB.`
      : !Number.isInteger(durationNumber) || durationNumber < 1
        ? "Inactivity period must be a whole number of epochs, at least 1."
        : undefined;
  const missing = !account
    ? host
      ? "the signed-in account"
      : "a connected wallet"
    : !recipientAddress.trim()
      ? "a recovery recipient address"
      : undefined;

  const loadIndexNumber = Number(loadIndex);
  const canLoad =
    /^0x[0-9a-fA-F]{64}$/.test(loadTxHash.trim()) && Number.isInteger(loadIndexNumber) && loadIndexNumber >= 0;

  async function create() {
    if (!account || inputError || missing) return;
    setBusy(true);
    setError(undefined);
    try {
      const ownerLock = account.primary.script;
      const tx = await tranfr.createTranfr({
        ownerLock,
        recipientLock: await scriptFromAddress(recipientAddress),
        capacity: ccc.fixedPointFrom(capacity),
        durationEpochs: BigInt(durationNumber),
      });
      await tx.completeInputsByCapacity(account.signer);
      // Change goes to the owner address, not just the wallet's recommended
      // one: CCC always adds a change cell, sized at least to the smallest
      // cell that lock can hold (CellOutput.occupiedSize: 61 CKB for
      // secp256k1, 63 for Omnilock), which leaves
      // the plain owner-address cell later renewals and reclaims spend to
      // authorize themselves, even if every input came from another address.
      await tx.completeFeeChangeToLock(account.signer, ownerLock);
      const txHash = await account.signer.sendTransaction(tx);
      props.onLog("Create submitted, waiting for it to be committed…", txHash);
      await client.waitTransaction(txHash, 0, 180_000);
      props.onLog("Tranfr cell created.", txHash);
      props.onCreated(txHash, durationNumber);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page-shell">
      <section className="policy-card" aria-labelledby="page-title">
        <div className="corner corner-top-left" aria-hidden="true" />
        <div className="corner corner-top-right" aria-hidden="true" />
        <div className="corner corner-bottom-left" aria-hidden="true" />
        <div className="corner corner-bottom-right" aria-hidden="true" />

        <header className="dashboard-topbar create-policy-topbar">
          <BrandLockup live={live} />
          <div className="topbar-actions">
            {walletMode && ownerAddress ? (
              <span className="account-chip" title={ownerAddress}>
                <span className="mono">{shortHex(ownerAddress, 8)}</span>
                {totalBalance !== undefined && <b>{formatCkb(totalBalance)} CKB</b>}
              </span>
            ) : (
              <span className="network-badge">CKB TESTNET</span>
            )}
            <span className="active-badge create-badge">CREATE</span>
          </div>
        </header>

        <div className="create-policy-form">
          <header className="policy-header">
            <h1 id="page-title">Create recovery policy</h1>
            <p>
              Define owner, recipient, and inactivity window. Assets stay under exclusive owner control until the
              deadline.
            </p>
          </header>

          <div className="breadcrumb" aria-hidden="true">
            <span className="breadcrumb-dot" />
            <span>Create a Tranfr</span>
          </div>

          <p className="notice">
            <strong>Testnet only.</strong> Use a wallet on CKB testnet. This page never asks for or stores a private
            key: your wallet signs every transaction.
          </p>

          {legacyKeys.length > 0 && (
            <div className="notice legacy-keys">
              <p>
                This browser still holds {legacyKeys.length === 1 ? "a private key" : `${legacyKeys.length} private keys`}{" "}
                generated by an earlier version of this demo. Testnet CKB or policies they control can only be
                reached with them, so copy them before deleting.
              </p>
              {revealLegacy && (
                <ul>
                  {legacyKeys.map((key) => (
                    <li key={key.name}>
                      {key.label}: <span className="mono wrap selectable">{key.value}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="key-actions">
                <button type="button" className="ghost-button" onClick={() => setRevealLegacy(!revealLegacy)}>
                  {revealLegacy ? "Hide keys" : "Show keys"}
                </button>
                <button type="button" className="ghost-button" onClick={props.onDeleteLegacyKeys}>
                  Delete them
                </button>
              </div>
            </div>
          )}

          <div className="chain-line">{chainLine}</div>

          <section className="form-section">
            <h2 className="form-section-title">Your wallet</h2>
            {account ? (
              <>
                <div className="wallet-row">
                  <span className="network-badge">{host?.name ?? wallet?.name ?? "Wallet"}</span>
                  <span className="mono" title={account.primary.address}>
                    {shortHex(account.primary.address, 10)}
                  </span>
                  <button type="button" className="ghost-button" onClick={() => copyAddress(account.primary.address)}>
                    {copyState === "copied" ? "Copied" : "Copy address"}
                  </button>
                  {!host && (
                    <button type="button" className="ghost-button" onClick={disconnect}>
                      Disconnect
                    </button>
                  )}
                </div>
                <p className="hint wallet-balance">
                  {totalBalance === undefined ? (
                    "Reading balance…"
                  ) : (
                    <>
                      Balance: <b>{formatCkb(totalBalance)} CKB</b>
                      {addressCount > 1 ? ` across this wallet's ${addressCount} addresses` : ""}
                    </>
                  )}
                </p>
                {totalBalance === 0n && (
                  <p className="hint">
                    This wallet has no testnet CKB yet. Fund it from the testnet faucet before creating, renewing,
                    reclaiming or claiming.
                  </p>
                )}
                {ownerAddressEmpty && (
                  <p className="hint owner-address-hint">
                    The address that will own this policy ({shortHex(account.primary.address, 10)}) holds no CKB of
                    its own yet; this wallet&rsquo;s funds are on its other addresses. Renewing and reclaiming need a
                    plain CKB cell at that exact address, so deploying sends its change (at least {ownerMinCellCkb} CKB, the smallest cell
                    that address can hold) there.
                    Keep a cell at that address for as long as you renew.
                  </p>
                )}
                {addressCount > 1 && (
                  <details className="wallet-addresses">
                    <summary>This wallet controls {addressCount} addresses</summary>
                    <ul>
                      {account.addresses.map((a, i) => (
                        <li key={a.lockHashPrefix}>
                          <span className="mono wrap">{a.address}</span>{" "}
                          {current?.[i] !== undefined && <b>{formatCkb(current[i])} CKB</b>}
                          {i === 0 && <span className="account-tag"> owns new policies</span>}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                <p className="hint">
                  This wallet funds and owns the policies you create here. The recipient claims later by connecting
                  their own wallet; give them a policy&rsquo;s transaction hash to track. Renewing, reclaiming and
                  claiming each need a little CKB in the acting wallet, which is how that wallet authorizes the
                  spend.
                </p>
                {copyState === "failed" && (
                  <p className="hint">
                    Couldn&rsquo;t copy automatically. Select the address and copy it:{" "}
                    <span className="mono wrap selectable">{account.primary.address}</span>
                  </p>
                )}
              </>
            ) : accountError ? (
              <p className="error">Couldn&rsquo;t read the wallet&rsquo;s addresses: {accountError}</p>
            ) : host ? (
              <p className="hint">Reading {host.name}&rsquo;s account…</p>
            ) : wallet ? (
              <p className="hint">Reading your {wallet.name} wallet…</p>
            ) : (
              <div className="wallet-row">
                <button type="button" className="amber-button" onClick={open}>
                  Connect wallet
                </button>
                <span>
                  Designed for any wallet CCC supports; tested on testnet with MetaMask, not yet with JoyID or
                  other wallets. The lock
                  checks only that the transaction includes an input from the owner&rsquo;s or recipient&rsquo;s own
                  address.
                </span>
              </div>
            )}
          </section>

          <section className="form-section">
            <h2 className="form-section-title">Policy</h2>

            <label className="field-label" htmlFor="recipient">
              Enter recipient address
            </label>
            <input
              id="recipient"
              className="field-control mono"
              value={recipientAddress}
              onChange={(event) => setRecipientAddress(event.target.value)}
              placeholder="ckt1…"
              spellCheck={false}
              autoComplete="off"
            />

            <label className="field-label period-label" htmlFor="capacity">
              Amount to protect (CKB)
            </label>
            <input
              id="capacity"
              className="field-control mono"
              type="number"
              min={MIN_CAPACITY_CKB}
              value={capacity}
              onChange={(event) => setCapacity(event.target.value)}
            />

            <label className="field-label period-label" htmlFor="duration">
              Inactivity period (epochs)
            </label>
            <input
              id="duration"
              className="field-control mono"
              type="number"
              min={1}
              step={1}
              value={duration}
              onChange={(event) => setDuration(event.target.value)}
            />
            <span className="hint">
              540 ≈ 90 days. Use 1 (≈ 4 hours) to try the recipient claim on testnet.{" "}
              <button type="button" className="link-action" onClick={() => setDuration("1")}>
                Use 1
              </button>
            </span>
          </section>

          <p className="helper-copy">
            Real Tranfr policies run on day-scale inactivity periods. Every renewal resets the deadline, so the
            recipient can only claim after the owner has genuinely stopped signing.
          </p>

          {inputError && <p className="error">{inputError}</p>}
          {missing && <p className="hint">Needs {missing} first.</p>}
          {error && <p className="error">{error}</p>}

          <button
            type="button"
            className="submit-button"
            onClick={create}
            disabled={busy || !!inputError || !!missing}
          >
            {busy ? "Deploying policy…" : "Deploy policy → ACTIVE"}
          </button>

          <section className="form-section tracked-section">
            <h2 className="form-section-title">Your policies</h2>
            {cells.length === 0 ? (
              <p className="hint">No policies tracked yet. Deploy one above, or paste an existing out point.</p>
            ) : (
              <ul className="tracked-list">
                {cells.map((cell) => (
                  <li key={cellKey(cell)}>
                    <span className="mono">
                      {shortHex(cell.txHash)}:{cell.index}
                    </span>
                    {cell.spent && (
                      <span className="tracked-status">{cell.spent.by === "claim" ? "claimed" : "reclaimed"}</span>
                    )}
                    <button type="button" className="amber-button" onClick={() => props.onOpen(cell)}>
                      Open
                    </button>
                    <button type="button" className="ghost-button" onClick={() => props.onUntrack(cell)}>
                      Stop tracking
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="track-existing">
              <input
                className="field-control mono track-hash"
                placeholder="Transaction hash (0x…)"
                value={loadTxHash}
                onChange={(event) => setLoadTxHash(event.target.value)}
                aria-label="Transaction hash"
              />
              <input
                className="field-control mono track-index"
                type="number"
                min={0}
                value={loadIndex}
                onChange={(event) => setLoadIndex(event.target.value)}
                aria-label="Output index"
              />
              <button
                type="button"
                className="ghost-button"
                disabled={!canLoad}
                onClick={() => {
                  props.onTrack({ txHash: loadTxHash.trim().toLowerCase(), index: loadIndexNumber });
                  setLoadTxHash("");
                }}
              >
                Track
              </button>
            </div>
          </section>
        </div>
      </section>
    </main>
  );
}
