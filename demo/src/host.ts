import { ccc } from "@ckb-ccc/connector-react";
import { client, generatePrivateKey } from "./chain";
import { loadStored, saveStored } from "./storage";

/**
 * Wallet mode — the demo embedded in a wallet, where the user is already
 * signed in.
 *
 * The create-tranfr-policy prototype starts from that state: no key setup and
 * no connect step, just recipient and inactivity period. Wallet mode renders
 * that flow. The signed-in account owns and funds the policy.
 *
 * A host wallet sets `window.__TRANFR_HOST__` before the app boots:
 *
 *     window.__TRANFR_HOST__ = { name: "Acme Wallet", signer: myCccSigner };
 *
 * The signer is passed straight through to the SDK's renew / reclaim / claim
 * builders (`ownerSigner` / `recipientSigner`, docs/security-model.md) and
 * signs through its own implementation — this app never asks for, stores, or
 * even sees a private key in wallet mode. Authorization is delegated, so any
 * lock the signer's wallet actually uses works (JoyID, a browser extension,
 * hardware wallet, anything CCC supports).
 */
export interface TranfrHost {
  /** Wallet name shown beside the account. */
  name?: string;
  /** The signed-in account's own signer. */
  signer: ccc.Signer;
}

declare global {
  interface Window {
    __TRANFR_HOST__?: TranfrHost;
  }
}

export interface HostAccount {
  name: string;
  signer: ccc.Signer;
  /** True when no host injected itself and the demo generated the account. */
  simulated: boolean;
}

function envFlag(): boolean {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const value = env?.VITE_WALLET_MODE;
  return value === "1" || value === "true";
}

/** Wallet mode is on when a host injected itself, or `?mode=wallet`, or VITE_WALLET_MODE. */
export function walletModeEnabled(): boolean {
  if (typeof window === "undefined") return false;
  if (window.__TRANFR_HOST__) return true;
  if (new URLSearchParams(window.location.search).get("mode") === "wallet") return true;
  return envFlag();
}

/**
 * The signed-in account. With a real host injected, its signer is used as-is
 * — no key of any kind passes through this app. With no host present (the
 * demo running standalone, not as part of a wallet) this falls back to a
 * local test key kept in local storage purely so wallet mode can be shown on
 * its own; fund that address from the testnet faucet before deploying a
 * policy. That fallback is for the demo's own standalone use and the
 * scripted testnet runs only — it never runs when a real host is present.
 */
export function resolveHostAccount(): HostAccount {
  const injected = typeof window === "undefined" ? undefined : window.__TRANFR_HOST__;
  if (injected) {
    if (!injected.signer || typeof injected.signer.signTransaction !== "function") {
      throw new Error("window.__TRANFR_HOST__.signer must be a ccc.Signer");
    }
    return { name: injected.name ?? "Wallet account", signer: injected.signer, simulated: false };
  }

  const stored = loadStored<ccc.Hex | undefined>("hostKey", undefined);
  const privateKey = stored ?? generatePrivateKey();
  if (!stored) saveStored("hostKey", privateKey);
  return { name: "Demo wallet account", signer: new ccc.SignerCkbPrivateKey(client, privateKey), simulated: true };
}
