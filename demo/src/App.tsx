import { useCallback, useEffect, useMemo, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import {
  ChainClock,
  Identity,
  REFRESH_INTERVAL_MS,
  errorMessage,
  formatDuration,
  identityFromSigner,
  readChainClock,
} from "./chain";
import { loadStored, saveStored } from "./storage";
import { resolveHostAccount, walletModeEnabled } from "./host";
import { LogEntry, TrackedCell, cellKey } from "./types";
import { CreateScreen } from "./components/CreateScreen";
import { PolicyDashboard } from "./components/PolicyDashboard";

function sameAddresses(a: Identity | undefined, b: Identity): boolean {
  return (
    a !== undefined &&
    a.signer === b.signer &&
    a.addresses.length === b.addresses.length &&
    a.addresses.every((address, i) => address.lockHashPrefix === b.addresses[i].lockHashPrefix)
  );
}

/**
 * Every address the account's signer reports. Re-read on the refresh interval
 * too, since a signer's set can grow (CKB key signers add anyone-can-pay
 * addresses once those hold cells); the identity object only changes when the
 * set does.
 */
function useIdentity(signer: ccc.Signer | undefined): { identity?: Identity; error?: string } {
  const [state, setState] = useState<{ identity?: Identity; error?: string }>({});
  useEffect(() => {
    let cancelled = false;
    setState({});
    if (!signer) return;
    const load = () =>
      identityFromSigner(signer)
        .then((next) => !cancelled && setState((prev) => (sameAddresses(prev.identity, next) ? prev : { identity: next })))
        .catch((err) => !cancelled && setState((prev) => (prev.identity ? prev : { error: errorMessage(err) })));
    load();
    const timer = setInterval(load, REFRESH_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [signer]);
  return state;
}

/** Private keys earlier versions of the demo generated and kept in local storage. */
export const LEGACY_KEY_ENTRIES = [
  { name: "ownerKey", label: "Owner key" },
  { name: "recipientKey", label: "Recipient key" },
  { name: "hostKey", label: "Wallet-mode account key" },
] as const;

export interface LegacyKey {
  name: string;
  label: string;
  value: string;
}

function readLegacyKeys(): LegacyKey[] {
  return LEGACY_KEY_ENTRIES.flatMap(({ name, label }) => {
    const value = loadStored<string | undefined>(name, undefined);
    return value ? [{ name, label, value }] : [];
  });
}

export function App() {
  // Wallet mode: the demo embedded in a wallet. An injected host's signer is
  // the account; without one the user connects a CCC wallet, as in the
  // standalone page. Either way one account plays both roles: it owns and
  // funds the policies it creates, and claims any policy naming it recipient.
  const walletMode = useMemo(walletModeEnabled, []);
  const host = useMemo(() => (walletMode ? resolveHostAccount() : undefined), [walletMode]);
  const connector = ccc.useSigner();
  const { open } = ccc.useCcc();
  const { identity: account, error: accountError } = useIdentity(host?.signer ?? connector);
  // Kept until the user deletes them: they may still control testnet CKB or
  // policies, and are the only copy.
  const [legacyKeys, setLegacyKeys] = useState<LegacyKey[]>(readLegacyKeys);
  const deleteLegacyKeys = () => {
    LEGACY_KEY_ENTRIES.forEach(({ name }) => saveStored(name, undefined));
    setLegacyKeys([]);
  };

  const [cells, setCells] = useState<TrackedCell[]>(() => loadStored("cells", []));
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const [clock, setClock] = useState<ChainClock>();
  const [clockError, setClockError] = useState<string>();
  const [refreshToken, setRefreshToken] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [log, setLog] = useState<LogEntry[]>([]);

  useEffect(() => saveStored("cells", cells), [cells]);

  const refresh = useCallback(() => {
    readChainClock()
      .then((next) => {
        setClock(next);
        setClockError(undefined);
      })
      .catch((err) => setClockError(errorMessage(err)));
    setRefreshToken((token) => token + 1);
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, REFRESH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const addLog = useCallback((message: string, txHash?: string) => {
    setLog((entries) => [{ id: Date.now() + Math.random(), time: new Date(), message, txHash }, ...entries].slice(0, 30));
  }, []);

  function track(cell: TrackedCell) {
    setCells((current) =>
      current.some((c) => c.txHash === cell.txHash && c.index === cell.index) ? current : [cell, ...current],
    );
  }

  function untrack(cell: TrackedCell) {
    setCells((current) => current.filter((c) => !(c.txHash === cell.txHash && c.index === cell.index)));
    setSelectedKey((current) => (current === cellKey(cell) ? null : current));
  }

  function replace(oldCell: TrackedCell, newCell: TrackedCell) {
    setCells((current) =>
      current.map((c) => (c.txHash === oldCell.txHash && c.index === oldCell.index ? newCell : c)),
    );
    setSelectedKey((current) => (current === cellKey(oldCell) ? cellKey(newCell) : current));
  }

  const selected = cells.find((cell) => cellKey(cell) === selectedKey);
  const chainLine = clock ? (
    <>
      Tip epoch {clock.tipEpoch.toFixed(3)} · 1 epoch ≈ {formatDuration(clock.msPerEpoch)}
      {clock.nominal ? " (nominal; live sample unavailable)" : " (live, last 2000 blocks)"}
    </>
  ) : clockError ? (
    <span className="error">Couldn&rsquo;t read the chain: {clockError}</span>
  ) : (
    "Reading chain…"
  );

  if (!selected) {
    return (
      <CreateScreen
        account={account}
        accountError={accountError}
        refreshToken={refreshToken}
        legacyKeys={legacyKeys}
        onDeleteLegacyKeys={deleteLegacyKeys}
        cells={cells}
        walletMode={walletMode}
        host={host}
        live={!!clock}
        chainLine={chainLine}
        onTrack={(cell) => {
          track(cell);
          setSelectedKey(cellKey(cell));
        }}
        onUntrack={untrack}
        onOpen={(cell) => setSelectedKey(cellKey(cell))}
        onCreated={(txHash, durationEpochs) => {
          const cell: TrackedCell = { txHash, index: 0, durationEpochs };
          track(cell);
          setSelectedKey(cellKey(cell));
        }}
        onLog={addLog}
      />
    );
  }

  return (
    <PolicyDashboard
      key={cellKey(selected)}
      cell={selected}
      cells={cells}
      account={account}
      accountError={accountError}
      onConnect={host ? undefined : open}
      clock={clock}
      now={now}
      refreshToken={refreshToken}
      entries={log}
      live={!!clock}
      onSelect={(cell) => setSelectedKey(cellKey(cell))}
      onBack={() => setSelectedKey(null)}
      onLog={addLog}
      onRenewed={(txHash, durationEpochs) => replace(selected, { txHash, index: 0, durationEpochs })}
      // Keep the cell tracked and selected, marked spent, so the dashboard
      // shows the outcome (with its transaction) instead of a dead out point.
      onSpent={(spent) => replace(selected, { ...selected, spent })}
      onRemove={() => untrack(selected)}
    />
  );
}
