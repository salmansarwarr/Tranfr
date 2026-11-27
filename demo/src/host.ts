import { ccc } from "@ckb-ccc/connector-react";

/**
 * Wallet mode — the demo embedded in a wallet, where the user is already
 * signed in.
 *
 * The create-tranfr-policy prototype starts from that state: no connect
 * step, just recipient, amount and inactivity period. The signed-in account
 * owns and funds the policy, and claims any policy that names it recipient.
 *
 * A host wallet sets `window.__TRANFR_HOST__` before the app boots:
 *
 *     window.__TRANFR_HOST__ = { name: "Acme Wallet", signer: myCccSigner };
 *
 * The signer is passed straight through to the SDK's builders and signs
 * through its own implementation; this app never asks for or sees a private
 * key. With no host injected (wallet mode opened with `?mode=wallet` in a
 * plain browser), the user connects a wallet through CCC instead.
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

/** The injected host's account, or undefined when none is present (the user connects a CCC wallet). */
export function resolveHostAccount(): HostAccount | undefined {
  const injected = typeof window === "undefined" ? undefined : window.__TRANFR_HOST__;
  if (!injected) return undefined;
  if (!injected.signer || typeof injected.signer.signTransaction !== "function") {
    throw new Error("window.__TRANFR_HOST__.signer must be a ccc.Signer");
  }
  return { name: injected.name ?? "Wallet account", signer: injected.signer };
}
