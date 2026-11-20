import { useEffect, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { Identity, formatCkb, generatePrivateKey, normalizePrivateKey, shortHex } from "../chain";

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
  const inputId = `${title.toLowerCase().replace(/\s+/g, "-")}-input`;

  // This key needs at least one spendable cell of its own to authorize a
  // renew/reclaim/claim (the lock has no witness of its own to sign with;
  // authorization is an input locked to this address) — so its testnet
  // balance matters here, unlike the funding wallet's. Polled, not fetched
  // once: this is the balance the "fund this address" hint below is telling
  // the user to go change, so a one-shot fetch would keep showing 0 CKB (and
  // the hint) after they've actually funded it, until something unrelated
  // happened to remount the card.
  useEffect(() => {
    let cancelled = false;
    setBalance(undefined);
    if (!identity) return;
    const fetchBalance = () =>
      identity.signer
        .getBalance()
        .then((value) => !cancelled && setBalance(value))
        .catch(() => !cancelled && setBalance(undefined));
    fetchBalance();
    const timer = setInterval(fetchBalance, 30_000);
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
