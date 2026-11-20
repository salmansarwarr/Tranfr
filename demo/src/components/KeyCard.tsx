import { useEffect, useRef, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { Identity, REFRESH_INTERVAL_MS, formatCkb, generatePrivateKey, normalizePrivateKey, shortHex } from "../chain";

/** Bounds a single balance fetch so a stalled call can't freeze polling for the rest of this identity's lifetime. */
const BALANCE_TIMEOUT_MS = 15_000;

interface KeyCardProps {
  title: string;
  description: string;
  privateKey?: ccc.Hex;
  identity?: Identity;
  onChange: (privateKey: ccc.Hex | undefined) => void;
}

export function KeyCard({ title, description, privateKey, identity, onChange }: KeyCardProps) {
  const [input, setInput] = useState("");
  const [error, setError] = useState<string>();
  const [revealed, setRevealed] = useState(false);
  const [balance, setBalance] = useState<bigint>();
  const [balanceStale, setBalanceStale] = useState(false);
  const inputId = `${title.toLowerCase().replace(/\s+/g, "-")}-input`;

  // This key needs at least one spendable cell of its own to authorize a
  // renew/reclaim/claim (the lock has no witness of its own to sign with;
  // authorization is an input locked to this address) — so its testnet
  // balance matters here, unlike the funding wallet's. Polled, not fetched
  // once: this is the balance the "fund this address" hint below is telling
  // the user to go change, so a one-shot fetch would keep showing 0 CKB (and
  // the hint) after they've actually funded it, until something unrelated
  // happened to remount the card.
  //
  // `cancelled` (reset per identity via the effect's own closure/cleanup,
  // same as every other async effect in this codebase) keeps a response from
  // a since-replaced identity from ever being applied here — and `inFlight`
  // is only ever released inside the `!cancelled` branches, never unconditionally,
  // so a stale identity's late response can't release it out from under the
  // *current* identity's own in-flight request (which would let two of the
  // current identity's requests overlap and risk an out-of-order overwrite).
  // `inFlight` otherwise skips a poll tick outright while the previous one is
  // still outstanding, both to avoid pointless concurrent requests against a
  // slow endpoint and so that, for one identity, responses can never arrive
  // out of order in the first place. A failure after a known-good value
  // flags it `stale` rather than erasing it or hiding the problem forever —
  // a real fetch failing shouldn't look identical to a healthy one. The
  // `try`/`catch` is defensive: a signer that violates its async contract and
  // throws synchronously instead of rejecting must still release `inFlight`,
  // or every later tick no-ops — likewise `BALANCE_TIMEOUT_MS`: a call that
  // never settles at all (a stalled connection, not just a fast rejection)
  // would otherwise freeze polling forever with no error to catch.
  const inFlight = useRef(false);
  const hasLoadedOnce = useRef(false);
  useEffect(() => {
    let cancelled = false;
    inFlight.current = false;
    hasLoadedOnce.current = false;
    setBalance(undefined);
    setBalanceStale(false);
    if (!identity) return;
    const fetchBalance = () => {
      if (inFlight.current) return;
      inFlight.current = true;
      const onSettled = () => {
        // `cancelled` belongs to this specific effect run (this identity). A
        // stale request must not touch `inFlight` at all once cancelled —
        // it's the *current* identity's own in-flight request now, not this
        // one's to release.
        if (cancelled) return;
        inFlight.current = false;
      };
      try {
        Promise.race([
          identity.signer.getBalance(),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out")), BALANCE_TIMEOUT_MS)),
        ])
          .then((value) => {
            onSettled();
            if (cancelled) return;
            hasLoadedOnce.current = true;
            setBalance(value);
            setBalanceStale(false);
          })
          .catch(() => {
            onSettled();
            if (cancelled) return;
            if (hasLoadedOnce.current) setBalanceStale(true);
          });
      } catch {
        inFlight.current = false;
      }
    };
    fetchBalance();
    const timer = setInterval(fetchBalance, REFRESH_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [identity]);

  function importKey() {
    const key = normalizePrivateKey(input);
    if (!key) {
      setError("Expected 32 bytes of hex (64 hex characters, optional 0x prefix).");
      return;
    }
    setError(undefined);
    setInput("");
    onChange(key);
  }

  return (
    <section className="key-card">
      <h3>{title}</h3>
      <p>{description}</p>

      {privateKey ? (
        <dl className="key-fields">
          <dt>Address</dt>
          <dd className="wrap">{identity?.address ?? "Deriving…"}</dd>
          <dt>Lock hash</dt>
          <dd title={identity?.lockHash}>{identity ? shortHex(identity.lockHash) : "…"}</dd>
          <dt>Testnet balance</dt>
          <dd>
            {balance === undefined ? "…" : `${formatCkb(balance)} CKB`}
            {balance === 0n && (
              <span className="hint"> — fund this address before renewing, reclaiming, or claiming.</span>
            )}
            {balanceStale && <span className="hint"> — couldn&rsquo;t refresh; may be out of date.</span>}
          </dd>
          <dt>Private key</dt>
          <dd className="wrap">
            {revealed ? privateKey : "•".repeat(24)}{" "}
            <button type="button" className="link-action" onClick={() => setRevealed(!revealed)}>
              {revealed ? "Hide" : "Reveal"}
            </button>
          </dd>
        </dl>
      ) : (
        <p>No key loaded.</p>
      )}

      <div className="key-actions">
        <button type="button" className="amber-button" onClick={() => onChange(generatePrivateKey())}>
          {privateKey ? "Replace with new key" : "Generate key"}
        </button>
        {privateKey && (
          <button type="button" className="ghost-button" onClick={() => onChange(undefined)}>
            Forget key
          </button>
        )}
      </div>

      <div className="key-import">
        <input
          id={inputId}
          className="field-control mono"
          type="password"
          placeholder="Or paste a testnet private key"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          aria-label={`${title} private key`}
        />
        <button type="button" className="ghost-button" onClick={importKey} disabled={!input.trim()}>
          Import
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
