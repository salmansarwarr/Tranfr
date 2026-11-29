import { useEffect, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { DEFAULT_DURATION_EPOCHS, TranfrStatus, unsafeLockReason } from "../../../sdk/src/index.js";
import {
  ChainClock,
  Identity,
  addressForRole,
  holdsRole,
  client,
  epochToNumber,
  errorMessage,
  estimateEpochTimeMs,
  formatCkb,
  formatEpoch,
  renewedPeriodEpochs,
  scriptFromAddress,
  shortHex,
  sinceToEpoch,
  tranfr,
  txUrl,
} from "../chain";
import { LogEntry, SpentRecord, TrackedCell, cellKey } from "../types";
import { ActivityLedger } from "./ActivityLedger";
import { BrandLockup } from "./BrandLockup";

interface PolicyDashboardProps {
  cell: TrackedCell;
  cells: TrackedCell[];
  /** The signed-in wallet; it acts as owner or recipient when one of its addresses holds that role. */
  account?: Identity;
  /** Why the account couldn't be read, if it couldn't. */
  accountError?: string;
  /** Opens the CCC connector; absent when an injected host provides the account. */
  onConnect?: () => void;
  clock?: ChainClock;
  now: number;
  refreshToken: number;
  entries: LogEntry[];
  live: boolean;
  onSelect: (cell: TrackedCell) => void;
  onBack: () => void;
  onLog: (message: string, txHash?: string) => void;
  onRenewed: (txHash: ccc.Hex, durationEpochs?: number) => void;
  /** This page's claim or reclaim spent the cell. */
  onSpent: (spent: SpentRecord) => void;
  onRemove: () => void;
}

/** True when the out point's transaction is committed with that output, but the cell is no longer live. */
async function outPointWasSpent(cell: TrackedCell): Promise<boolean> {
  const result = await client.getTransaction(cell.txHash);
  if (result?.status !== "committed" || cell.index >= result.transaction.outputs.length) return false;
  return (await client.getCellLive({ txHash: cell.txHash, index: cell.index }, false)) === undefined;
}

/** Splits a millisecond countdown into the prototype's DAYS / HRS / MIN / SEC cells. */
function countdownCells(ms: number | undefined): [string, string][] {
  const total = ms === undefined ? 0 : Math.max(0, Math.floor(ms / 1000));
  const pad = (value: number) => String(value).padStart(2, "0");
  return [
    [pad(Math.floor(total / 86_400)), "DAYS"],
    [pad(Math.floor((total % 86_400) / 3600)), "HRS"],
    [pad(Math.floor((total % 3600) / 60)), "MIN"],
    [pad(total % 60), "SEC"],
  ];
}

export function PolicyDashboard(props: PolicyDashboardProps) {
  const { cell, cells, account, accountError, onConnect, clock, now, refreshToken, entries, live } = props;
  const [status, setStatus] = useState<TranfrStatus>();
  const [loadError, setLoadError] = useState<string>();
  // The out point's transaction is on chain but the cell is no longer live:
  // spent by someone or something other than this page.
  const [spentElsewhere, setSpentElsewhere] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [viewingAs, setViewingAs] = useState<"owner" | "recipient">("owner");
  const [advanced, setAdvanced] = useState(false);
  const [renewEpochs, setRenewEpochs] = useState("");
  const [allowEarlier, setAllowEarlier] = useState(false);
  const [newRecipient, setNewRecipient] = useState("");
  const [reclaimTo, setReclaimTo] = useState("");
  const [claimTo, setClaimTo] = useState("");
  // Plain CKB at each exact role address this wallet holds, by lock-hash
  // prefix. Controlling the address isn't enough to act: the lock needs an
  // input from that address itself, so it must hold a spendable cell.
  const [roleFunds, setRoleFunds] = useState<Record<string, bigint>>({});
  // Why a role address this wallet holds would let anyone act in that role
  // (anyone-can-pay and the like), by prefix.
  const [unsafeRoles, setUnsafeRoles] = useState<Record<string, string>>({});

  useEffect(() => {
    // Spent by this page: the outcome is already known, and the cell is gone.
    if (cell.spent) return;
    let cancelled = false;
    tranfr
      .getTranfrStatus({ txHash: cell.txHash, index: cell.index })
      .then((result) => {
        if (cancelled) return;
        setStatus(result);
        setLoadError(undefined);
        setSpentElsewhere(false);
      })
      .catch(async (err) => {
        const message = errorMessage(err);
        // A committed transaction with this output, whose cell is no longer
        // live, was spent elsewhere: not an error. Anything else (an unknown
        // hash, an RPC failure) still is.
        const spent = await outPointWasSpent(cell).catch(() => false);
        if (cancelled) return;
        setStatus(undefined);
        setSpentElsewhere(spent);
        setLoadError(spent ? undefined : message);
      });
    return () => {
      cancelled = true;
    };
  }, [cell.txHash, cell.index, cell.spent, refreshToken]);

  useEffect(() => {
    if (!status) return;
    const addresses = [status.ownerLockHashPrefix, status.recipientLockHashPrefix]
      .map((prefix) => addressForRole(account, prefix))
      .filter((address) => address !== undefined);
    if (addresses.length === 0) return;
    let cancelled = false;
    // getBalanceSingle counts plain cells only (no type script, empty data):
    // exactly the cells the SDK can use to authorize a spend.
    Promise.all(addresses.map(async (a) => [a.lockHashPrefix, await client.getBalanceSingle(a.script)] as const))
      .then((entries) => !cancelled && setRoleFunds(Object.fromEntries(entries)))
      .catch(() => !cancelled && setRoleFunds({}));
    Promise.all(addresses.map(async (a) => [a.lockHashPrefix, await unsafeLockReason(client, a.script)] as const))
      .then((entries) => {
        if (cancelled) return;
        const unsafe: Record<string, string> = {};
        for (const [prefix, reason] of entries) if (reason) unsafe[prefix] = reason;
        setUnsafeRoles(unsafe);
      })
      .catch(() => !cancelled && setUnsafeRoles({}));
    return () => {
      cancelled = true;
    };
  }, [status, account, refreshToken, busy]);

  // Open the dashboard in the role the wallet can act in — any of its
  // addresses counts, not just the recommended one.
  useEffect(() => {
    if (!status) return;
    const isOwner = holdsRole(account, status.ownerLockHashPrefix);
    const isRecipient = holdsRole(account, status.recipientLockHashPrefix);
    setViewingAs(!isOwner && isRecipient ? "recipient" : "owner");
  }, [status?.ownerLockHashPrefix, status?.recipientLockHashPrefix, account]);

  async function run(
    label: string,
    build: () => Promise<ccc.Transaction>,
    after: (txHash: ccc.Hex, tx: ccc.Transaction) => void,
  ) {
    setBusy(label);
    setActionError(undefined);
    try {
      const tx = await build();
      const txHash = await client.sendTransaction(tx);
      props.onLog(`${label} submitted, waiting for it to be committed…`, txHash);
      await client.waitTransaction(txHash, 0, 180_000);
      props.onLog(`${label} committed.`, txHash);
      after(txHash, tx);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusy(undefined);
    }
  }

  const outPointLabel = `${shortHex(cell.txHash)}:${cell.index}`;

  const topbar = (badge: string, deadlineStyle: boolean) => (
    <header className="dashboard-topbar">
      <BrandLockup live={live} titleId="dashboard-title" />
      <div className="topbar-actions">
        {cells.length > 1 && (
          <select
            className="policy-switch"
            aria-label="Tracked policy"
            value={cellKey(cell)}
            onChange={(event) => {
              const next = cells.find((candidate) => cellKey(candidate) === event.target.value);
              if (next) props.onSelect(next);
            }}
          >
            {cells.map((candidate) => (
              <option key={cellKey(candidate)} value={cellKey(candidate)}>
                {shortHex(candidate.txHash, 6)}:{candidate.index}
              </option>
            ))}
          </select>
        )}
        <span className={`active-badge${deadlineStyle ? " deadline-badge" : ""}`}>{badge}</span>
        <button type="button" className="reset-button" onClick={props.onBack}>
          Reset
        </button>
      </div>
    </header>
  );

  if (cell.spent || spentElsewhere) {
    const spent = cell.spent;
    const claimed = spent?.by === "claim";
    const badge = !spent ? "SPENT" : claimed ? "CLAIMED" : "SPENT";
    return (
      <main className="dashboard-shell">
        <section className="dashboard-card" aria-labelledby="dashboard-title">
          {topbar(badge, false)}
          <div className="dashboard-content">
            <section className="dashboard-main spent-panel" aria-label="Policy status">
              <nav className="lifecycle" aria-label="Policy lifecycle">
                <span className="completed-step">CREATE</span>
                <i className="lifecycle-connector" aria-hidden="true" />
                <span className="completed-step">ACTIVE</span>
                <i className="lifecycle-connector" aria-hidden="true" />
                <span className={claimed ? "completed-step" : undefined}>DEADLINE</span>
                <i className="lifecycle-connector" aria-hidden="true" />
                {claimed ? <strong className="current-step">CLAIMED</strong> : <span>CLAIMED</span>}
              </nav>
              <p className="mono">{outPointLabel}</p>
              {spent ? (
                <div className="spent-outcome">
                  <h2>{claimed ? "Claimed" : "Spent: reclaimed by the owner"}</h2>
                  <p>
                    {claimed
                      ? `The recovery recipient's claim is committed${spent.ckb ? `: ${spent.ckb} CKB moved out of the policy` : ""}.`
                      : `The owner's reclaim is committed${spent.ckb ? `: ${spent.ckb} CKB returned` : ""}.`}{" "}
                    This policy's cell is spent, so there is nothing left to act on.
                  </p>
                  <p>
                    Transaction:{" "}
                    <a className="mono" href={txUrl(spent.txHash)} target="_blank" rel="noreferrer">
                      {shortHex(spent.txHash)}
                    </a>
                  </p>
                </div>
              ) : (
                <div className="spent-outcome">
                  <h2>Already spent</h2>
                  <p>
                    This policy&rsquo;s cell has already been spent, so there is nothing left to act on here. It
                    may have been claimed, reclaimed or renewed from another browser or wallet; a renewal creates a
                    new cell, which you can track by its transaction hash.
                  </p>
                </div>
              )}
              <div className="dashboard-actions-stacked owner-followup-actions">
                <button type="button" className="outline-action" onClick={props.onRemove}>
                  Stop tracking
                </button>
              </div>
            </section>
            <aside className="activity-panel" aria-label="Policy details and activity ledger">
              <ActivityLedger entries={entries} />
            </aside>
          </div>
        </section>
      </main>
    );
  }

  if (!status) {
    return (
      <main className="dashboard-shell">
        <section className="dashboard-card" aria-labelledby="dashboard-title">
          {topbar("LOADING", false)}
          <div className="dashboard-content">
            <section className="dashboard-main" aria-label="Policy status">
              <p className="mono">{outPointLabel}</p>
              {loadError ? <p className="error">{loadError}</p> : <p className="hint">Loading status…</p>}
              <div className="dashboard-actions-stacked owner-followup-actions">
                <button type="button" className="outline-action" onClick={props.onRemove}>
                  Stop tracking
                </button>
              </div>
            </section>
            <aside className="activity-panel" aria-label="Policy details and activity ledger">
              <ActivityLedger entries={entries} />
            </aside>
          </div>
        </section>
      </main>
    );
  }

  const deadlineEpoch = sinceToEpoch(status.deadlineSince);
  const currentEpoch = sinceToEpoch(status.currentEpochSince);
  const ownerAddress = addressForRole(account, status.ownerLockHashPrefix);
  const recipientAddress = addressForRole(account, status.recipientLockHashPrefix);
  const isOwner = ownerAddress !== undefined;
  const isRecipient = recipientAddress !== undefined;
  const recipientBalance = recipientAddress ? roleFunds[recipientAddress.lockHashPrefix] : undefined;
  const recipientUnfunded = recipientBalance === 0n;
  const ownerBalance = ownerAddress ? roleFunds[ownerAddress.lockHashPrefix] : undefined;
  const ownerUnfunded = ownerBalance === 0n;
  // Any plain cell there will do; the smallest one that lock can hold is the least to send.
  const minCellCkb = (address: { script: ccc.Script } | undefined) =>
    address ? ccc.CellOutput.from({ capacity: 0, lock: address.script }).occupiedSize : 0;
  const recipientMinCellCkb = minCellCkb(recipientAddress);
  const ownerMinCellCkb = minCellCkb(ownerAddress);
  const ownerUnsafe = ownerAddress ? unsafeRoles[ownerAddress.lockHashPrefix] : undefined;
  const recipientUnsafe = recipientAddress ? unsafeRoles[recipientAddress.lockHashPrefix] : undefined;
  const claimable = status.isClaimable;
  const deadlineValid = status.deadlineValid;
  const deadlineMs = clock && deadlineValid ? estimateEpochTimeMs(clock, epochToNumber(deadlineEpoch)) : undefined;
  const remainingMs = deadlineMs === undefined ? undefined : deadlineMs - now;

  // The window the progress bar fills: the period this cell was created or
  // renewed with, falling back to the default when the cell was only tracked.
  const windowEpochs = cell.durationEpochs ?? Number(DEFAULT_DURATION_EPOCHS);
  const remainingEpochs = Number(status.epochsRemaining);
  const elapsedPct = claimable
    ? 100
    : Math.max(0, Math.min(100, ((windowEpochs - remainingEpochs) / windowEpochs) * 100));

  const badge = !deadlineValid ? "NO VALID DEADLINE" : claimable ? "DEADLINE PASSED" : "ACTIVE";
  const renewValid = renewEpochs.trim() === "" || (Number.isInteger(Number(renewEpochs)) && Number(renewEpochs) >= 1);

  // Heartbeat/renew/reclaim/claim on a typed cell (e.g. a UDT) need that
  // type script's cell deps, and a typed claim also needs the owner's full
  // lock (only its 20-byte prefix is on chain) — neither of which this demo
  // collects. Rather than build a request that the SDK will reject, typed
  // policies are watch-only here.
  const isTyped = !!status.cell.cellOutput.type;

  // The renewal's period, read back from its own transaction: without an
  // explicit delay the SDK renews for the cell's period, never less than
  // 540 epochs, which can differ from the period this page recorded.
  const renewedPeriod = (tx: ccc.Transaction) => renewedPeriodEpochs(tx, status!.currentEpochSince);

  /** Primary action: extends the deadline only, never touches the recipient. */
  async function heartbeat() {
    await run(
      "Renew",
      async () => tranfr.renewTranfr({ cell: status!.cell, ownerSigner: account!.signer }),
      (txHash, tx) => props.onRenewed(txHash, renewedPeriod(tx)),
    );
  }

  /** Advanced form: an explicit policy update, which may also change the recipient. */
  async function updatePolicy() {
    const epochs = renewEpochs.trim();
    await run(
      "Renew",
      async () =>
        tranfr.renewTranfr({
          cell: status!.cell,
          ownerSigner: account!.signer,
          newDurationEpochs: epochs ? BigInt(Number(epochs)) : undefined,
          allowEarlierDeadline: allowEarlier,
          newRecipientLock: newRecipient.trim() ? await scriptFromAddress(newRecipient) : undefined,
        }),
      (txHash, tx) => props.onRenewed(txHash, epochs ? Number(epochs) : renewedPeriod(tx)),
    );
  }

  return (
    <main className="dashboard-shell">
      <section className="dashboard-card" aria-labelledby="dashboard-title">
        {topbar(badge, claimable)}

        <div className="dashboard-content">
          <section className="dashboard-main" aria-label="Policy status">
            <nav className="lifecycle" aria-label="Policy lifecycle">
              <span className="completed-step">CREATE</span>
              <i className="lifecycle-connector" aria-hidden="true" />
              {claimable ? <span className="completed-step">ACTIVE</span> : <strong className="current-step">ACTIVE</strong>}
              <i className="lifecycle-connector" aria-hidden="true" />
              {claimable ? <strong className="current-step">DEADLINE</strong> : <span>DEADLINE</span>}
              <i className="lifecycle-connector" aria-hidden="true" />
              <span>CLAIMED</span>
            </nav>

            <div className="asset-panel">
              <p>Protected assets</p>
              <strong>
                <span className="asset-amount">{formatCkb(status.cell.cellOutput.capacity)}</span>
                <span className="asset-denomination">CKB</span>
              </strong>
              <span>Cell · time-lock + input-presence authorization 🔒</span>
              {claimable ? (
                <b className="claimable-flag">Recipient can claim</b>
              ) : (
                <b>Owner exclusive control</b>
              )}
            </div>

            {!deadlineValid && (
              <p className="notice invalid-deadline">
                <strong>The recipient can never claim this policy.</strong> Its deadline isn&rsquo;t an absolute
                epoch value, the only kind the lock accepts, so the recovery window never opens. The owner can still
                reclaim it. Cells aren&rsquo;t checked when they&rsquo;re created, so this one wasn&rsquo;t built by
                this demo or the SDK.
              </p>
            )}
            <p className="countdown-label">
              {!deadlineValid ? "Recovery window" : claimable ? "Recovery window is open" : "Recovery window opens in"}
            </p>
            <div
              className="countdown"
              aria-label={claimable ? "Recovery window open" : "Time until the recovery window opens"}
            >
              {countdownCells(claimable ? 0 : remainingMs).map(([value, label]) => (
                <div className="countdown-cell" key={label}>
                  <strong>{deadlineMs === undefined && !claimable ? "--" : value}</strong>
                  <span>{label}</span>
                </div>
              ))}
            </div>
            <div
              className="progress-track"
              aria-label={`${Math.round(elapsedPct)}% of the inactivity window elapsed`}
            >
              <span style={{ width: `${elapsedPct}%` }} />
            </div>

            <div className="account-grid">
              <div className="account-card">
                <span>OWNER</span>
                <strong title={status.ownerLockHashPrefix}>{shortHex(status.ownerLockHashPrefix)}</strong>
                <p>{claimable ? "Can still spend · reclaim" : "Can spend · heartbeat · reclaim"}</p>
                {ownerAddress && (
                  <span className="account-tag" title={ownerAddress.address}>
                    your wallet{ownerAddress !== account?.primary ? " (another of its addresses)" : ""}
                  </span>
                )}
              </div>
              <div className="account-card">
                <span>RECOVERY RECIPIENT</span>
                <strong title={status.recipientLockHashPrefix}>{shortHex(status.recipientLockHashPrefix)}</strong>
                <p>{!deadlineValid ? "Can never claim" : claimable ? "Can claim (now)" : "Blocked by time-lock"}</p>
                {recipientAddress && (
                  <span className="account-tag" title={recipientAddress.address}>
                    your wallet{recipientAddress !== account?.primary ? " (another of its addresses)" : ""}
                  </span>
                )}
              </div>
            </div>

            <section
              className={`role-controls ${viewingAs === "owner" ? "owner-controls" : "recipient-controls"}`}
              aria-labelledby="role-controls-title"
            >
              <div className="role-controls-heading">
                <span className="role-controls-dot" aria-hidden="true" />
                <h2 id="role-controls-title">
                  {viewingAs === "owner" ? "Owner controls" : "Recovery recipient controls"}
                </h2>
              </div>

              {!account && (
                <div className="role-controls-message">
                  {accountError
                    ? `Couldn't read the wallet's addresses: ${accountError}`
                    : onConnect
                      ? "No wallet connected. Connect the wallet that owns this policy, or the one it names as recipient."
                      : "Reading the host wallet's account…"}
                  {!accountError && onConnect && (
                    <div className="dashboard-actions-stacked owner-followup-actions">
                      <button type="button" className="amber-button" onClick={onConnect}>
                        Connect wallet
                      </button>
                    </div>
                  )}
                </div>
              )}
              {isTyped && (
                <p className="role-controls-message">
                  This policy protects a typed cell (e.g. a UDT). This demo doesn&rsquo;t collect that type
                  script&rsquo;s cell deps or the owner&rsquo;s full lock, so it can only show status here, watch-only
                  — use the SDK directly (<span className="mono">cellDeps</span>/<span className="mono">ownerLock</span>)
                  to act on it.
                </p>
              )}
              {(ownerUnsafe || recipientUnsafe) && (
                <div className="notice unsafe-role">
                  <p>
                    <strong>
                      Anyone can act as this policy&rsquo;s {ownerUnsafe ? "owner" : "recovery recipient"}.
                    </strong>{" "}
                    The address it names for that role is one of your wallet&rsquo;s, but{" "}
                    {ownerUnsafe ?? recipientUnsafe}. The lock accepts any input from that address as
                    authorization, so anyone can include one
                    {ownerUnsafe ? " and take the funds at any time" : " and claim once the deadline passes"}.
                    {ownerUnsafe
                      ? " Reclaim to a normal address now."
                      : " If you own this policy too, renew it with a normal recipient address."}
                  </p>
                </div>
              )}
              {viewingAs === "owner" ? (
                <>
                  <p className="role-controls-message">
                    {!isOwner
                      ? account
                        ? "None of your wallet's addresses owns this policy, so you can watch it but not act as owner."
                        : "Connect the owner's wallet to act as owner."
                      : claimable
                        ? "Deadline has passed. You can still reclaim — crossing the deadline never removes your right to your own assets."
                        : "Your assets remain under your control. Send a heartbeat to push the deadline back."}
                  </p>
                  {ownerAddress && ownerUnfunded && (
                    <div className="notice owner-funding">
                      <p>
                        <strong>Fund the owner address before renewing or reclaiming.</strong> Your wallet controls
                        the address this policy names as owner, but that exact address holds no spendable CKB. Each
                        owner action is authorized by an input from that address, so CKB on your wallet&rsquo;s other
                        addresses can&rsquo;t stand in for it. Send at least {ownerMinCellCkb} CKB (the smallest cell
                        that address can hold) to:
                      </p>
                      <p className="mono wrap selectable">{ownerAddress.address}</p>
                    </div>
                  )}
                  {isOwner && (
                    <p className="hint heartbeat-period">
                      A heartbeat renews for this policy&rsquo;s own period, never less than {DEFAULT_DURATION_EPOCHS.toString()}{" "}
                      epochs (&asymp; 90 days), so a short test period becomes 90 days. To renew for a shorter delay, set
                      it under Update policy.
                    </p>
                  )}
                  <button
                    type="button"
                    className="role-controls-button role-primary"
                    disabled={!isOwner || !!busy || isTyped || ownerUnfunded}
                    onClick={() => heartbeat()}
                  >
                    {busy === "Renew" ? "Sending heartbeat…" : "Send heartbeat"}
                  </button>
                  <div className="dashboard-actions-stacked owner-followup-actions">
                    <button
                      type="button"
                      className="heartbeat-button"
                      disabled={!isOwner || !!busy || isTyped || ownerUnfunded}
                      onClick={() =>
                        run(
                          "Reclaim",
                          async () =>
                            tranfr.buildOwnerReclaim({
                              cell: status.cell,
                              ownerSigner: account!.signer,
                              toLock: reclaimTo.trim() ? await scriptFromAddress(reclaimTo) : undefined,
                            }),
                          (txHash) => props.onSpent({ by: "reclaim", txHash, ckb: formatCkb(status.cell.cellOutput.capacity) }),
                        )
                      }
                    >
                      {busy === "Reclaim" ? "Reclaiming…" : "Reclaim assets"}
                    </button>
                    <button
                      type="button"
                      className="outline-action"
                      aria-expanded={advanced}
                      onClick={() => setAdvanced(!advanced)}
                    >
                      {advanced ? "Hide policy settings" : "Update policy"}
                    </button>
                  </div>

                  {advanced && (
                    <div className="policy-advanced">
                      <label className="field-label" htmlFor="renew-epochs">
                        New delay (epochs, optional)
                      </label>
                      <input
                        id="renew-epochs"
                        className="field-control mono"
                        type="number"
                        min={1}
                        step={1}
                        value={renewEpochs}
                        onChange={(event) => setRenewEpochs(event.target.value)}
                        placeholder={`Keep this cell's period (at least ${DEFAULT_DURATION_EPOCHS})`}
                      />

                      <label className="checkbox">
                        <input
                          type="checkbox"
                          checked={allowEarlier}
                          onChange={(event) => setAllowEarlier(event.target.checked)}
                        />
                        Allow moving the deadline earlier
                      </label>

                      <label className="field-label" htmlFor="new-recipient">
                        New recipient address (optional)
                      </label>
                      <input
                        id="new-recipient"
                        className="field-control mono"
                        value={newRecipient}
                        onChange={(event) => setNewRecipient(event.target.value)}
                        placeholder="ckt1…"
                      />

                      <label className="field-label" htmlFor="reclaim-to">
                        Reclaim to address (optional)
                      </label>
                      <input
                        id="reclaim-to"
                        className="field-control mono"
                        value={reclaimTo}
                        onChange={(event) => setReclaimTo(event.target.value)}
                        placeholder="Defaults to your wallet"
                      />

                      <div className="dashboard-actions-stacked owner-followup-actions">
                        <button
                          type="button"
                          className="amber-button"
                          disabled={!isOwner || !!busy || !renewValid || isTyped || ownerUnfunded}
                          onClick={() => updatePolicy()}
                        >
                          {busy === "Renew" ? "Renewing…" : "Renew"}
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <p className="role-controls-message">
                    {!isRecipient
                      ? account
                        ? "This policy names another wallet as its recovery recipient; they claim by connecting it."
                        : "Connect the recipient's wallet to claim."
                      : !deadlineValid
                        ? "This policy's deadline is invalid, so the recipient can never claim it."
                        : claimable
                        ? "Open. You may claim now — but the owner can still reclaim first. Whoever's transaction lands first wins."
                        : "The recovery window is not open yet. You may claim after the deadline if the owner has not reclaimed."}
                  </p>
                  {recipientAddress && recipientUnfunded && (
                    <div className="notice recipient-funding">
                      <p>
                        <strong>Fund the recipient address before claiming.</strong> Your wallet controls the address
                        this policy names as recipient, but that exact address holds no spendable CKB. A claim is
                        authorized by an input from that address, so CKB on your wallet&rsquo;s other addresses
                        can&rsquo;t stand in for it. Send at least {recipientMinCellCkb} CKB (the smallest cell that
                        address can hold) to:
                      </p>
                      <p className="mono wrap selectable">{recipientAddress.address}</p>
                    </div>
                  )}
                  {recipientAddress && recipientBalance !== undefined && !recipientUnfunded && (
                    <p className="hint recipient-ready">
                      Ready to authorize: the recipient address holds {formatCkb(recipientBalance)} CKB.
                    </p>
                  )}
                  <button
                    type="button"
                    className="role-controls-button role-primary claim-action"
                    disabled={!isRecipient || !claimable || !!busy || isTyped || recipientUnfunded}
                    onClick={() =>
                      run(
                        "Claim",
                        async () =>
                          tranfr.buildRecoveryClaim({
                            cell: status.cell,
                            recipientSigner: account!.signer,
                            toLock: claimTo.trim() ? await scriptFromAddress(claimTo) : undefined,
                          }),
                        (txHash) => props.onSpent({ by: "claim", txHash, ckb: formatCkb(status.cell.cellOutput.capacity) }),
                      )
                    }
                  >
                    {busy === "Claim" ? "Claiming…" : "Attempt claim"}
                  </button>
                  <label className="field-label" htmlFor="claim-to" style={{ marginTop: 12 }}>
                    Claim to address (optional)
                  </label>
                  <input
                    id="claim-to"
                    className="field-control mono"
                    value={claimTo}
                    onChange={(event) => setClaimTo(event.target.value)}
                    placeholder="Defaults to your wallet"
                  />
                </>
              )}

              {actionError && <p className="error">{actionError}</p>}
            </section>
          </section>

          <aside className="activity-panel" aria-label="Policy details and activity ledger">
            <div className="policy-details">
              <h2>POLICY</h2>
              <p>
                Cell:{" "}
                <b className="mono">
                  <a href={txUrl(cell.txHash)} target="_blank" rel="noreferrer">
                    {outPointLabel}
                  </a>
                </b>
              </p>
              <p>
                Period: <b>{cell.durationEpochs ? `${cell.durationEpochs} epochs` : "set at creation"}</b>
              </p>
              <p>
                Deadline epoch: <b className="mono">{formatEpoch(deadlineEpoch)}</b>
              </p>
              <p>
                Current epoch: <b className="mono">{formatEpoch(currentEpoch)}</b>
              </p>
              <p>
                Epochs remaining: <b>{status.epochsRemaining.toString()}</b>
              </p>
              <div className="dashboard-actions-stacked owner-followup-actions">
                <button type="button" className="outline-action" onClick={props.onRemove}>
                  Stop tracking
                </button>
              </div>
            </div>
            <ActivityLedger entries={entries} />
          </aside>
        </div>

        <footer className="view-switch" aria-label="Choose simulator view">
          <button type="button" aria-pressed={viewingAs === "owner"} onClick={() => setViewingAs("owner")}>
            View as owner
          </button>
          <button type="button" aria-pressed={viewingAs === "recipient"} onClick={() => setViewingAs("recipient")}>
            View as recovery recipient
          </button>
        </footer>
      </section>
    </main>
  );
}
