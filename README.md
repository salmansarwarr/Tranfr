# Tranfr

Programmable recovery for CKB self-custody: a lock script that lets an owner
keep full control of their assets while active, and lets a designated
recovery recipient claim them if the owner goes inactive past a deadline.
No custodian, no oracle, no protocol changes.

**Status:** proof of concept, deployed on CKB testnet only. Not audited. Don't
use it with real funds.

---

## The problem

A CKB cell's spending conditions answer to its lock. With an ordinary
single-key lock, if that key is lost or its holder becomes unavailable, the
funds are unreachable for good: the cell stays valid on chain, but nobody can
satisfy its lock. The existing options each trade something away:

- **Multisig**: needs several parties for every normal operation
- **Custodians**: add a trusted intermediary
- **Manual inheritance**: relies on off-chain coordination
- **Application-specific recovery**: isn't reusable elsewhere
- **A plain single-key lock**: has no fallback at all

Tranfr adds a recovery path using CKB's cell model and its `since` timelock,
without any of those tradeoffs.

## How it works

A Tranfr cell is locked by one small lock script whose args name an
**owner**, a **recipient**, and a **deadline** (an absolute epoch), each as a
20-byte lock-hash prefix rather than a key. The lock verifies no signature
and has no witness of its own: a spend is authorized by the *presence* of an
input elsewhere in the transaction whose own lock hash matches one of those
prefixes — so a role's security is exactly the security of whatever lock its
holder already uses (`docs/security-model.md`). The lock has two independent
ways to unlock:

| Path | Authorized by | When it's valid |
|---|---|---|
| **Owner** | An input in the transaction locked to the owner's own lock | Always, with no time check at all |
| **Recipient** | An input in the transaction locked to the recipient's own lock | Only once the chain has reached the deadline |

Everything else is built from these two paths:

- **Renew** (the "heartbeat"): the owner spends the cell and recreates it
  with a later deadline, optionally naming a new recipient. There's no
  separate renewal mechanism; it's just an owner spend. By default the SDK
  renews for the cell's own period (at least 90 days), so a heartbeat never
  silently shortens a longer period.
- **Reclaim**: the owner spends the cell anywhere, at any time, including a
  typed cell (capacity and tokens together).
- **Claim**: once the deadline has passed, the recipient spends the cell. For a
  plain CKB cell they take everything; for a **typed** cell (a UDT, say) they
  keep the tokens while the cell's CKB capacity returns to the owner, so leaving
  someone only tokens doesn't also give away the backing CKB.

The recipient's transaction must declare a `since` value at or past the
deadline. CKB consensus won't include a transaction in a block until the
chain reaches every input's `since`, so the recipient can't claim early,
regardless of who authorizes the spend.

### Why the owner path has no time limit

Earlier versions of this design tried to stop the owner from acting after
the deadline. Community review (thanks, Tianji) showed that this can't be
enforced simply. CKB's `since` only expresses a lower bound ("not before X"),
so an owner transaction signed before the deadline but broadcast after it
couldn't be reliably rejected. Closing that gap needed a multi-step
`BEGIN_OWNER_OP` / `PENDING_OWNER_OP` state machine with header dependencies.

This design removes the requirement instead. The owner can always act, so there's no
"before the deadline" condition to race against. The recipient path needs
only a lower bound, which `since` enforces against the real chain at
inclusion time. The trade-off is deliberate: after the deadline, owner and
recipient can both spend, and whoever's transaction lands first wins. An
active owner always keeps control; recovery is for owners who stop acting.

Full rules: [`docs/spec.md`](docs/spec.md). Reasoning, trust assumptions and
limits: [`docs/security-model.md`](docs/security-model.md).

## Important limitations

- **The testnet deployment is upgradeable.** It uses Type ID, so whoever
  holds the deployer key can replace the script for every Tranfr cell. This
  must not carry over to a mainnet deployment.
- **Authorization is delegated, with no restriction on lock type.** Owner and
  recipient can now be any lock — a multisig, JoyID, a hardware wallet's own
  scheme — because the lock only checks that a matching input is present, not
  that a specific signature verifies. The flip side: a role given a lock
  anyone can satisfy (such as `always-success`, or an anyone-can-pay address,
  whose cells anyone can include by topping them up) hands that role to
  everyone, and the on-chain lock itself cannot tell the difference. The SDK
  refuses the anyone-can-spend locks it recognizes when a role is named
  (`allowUnsafeLock` overrides, for testing); that is best effort, not a
  guarantee.
- **It doesn't protect against a stolen owner key.** The owner path is
  unconditional, so a thief with the owner key has full control. Tranfr
  covers inactivity and key loss, not theft.
- **Single recipient only.** No social or threshold recovery.
- **Epoch-based deadlines.** An epoch is roughly 4 hours and drifts with
  difficulty; 540 epochs measured at about 90 days. Wall-clock estimates are
  approximate.
- **No off-chain notification.** Nothing reminds the owner to renew.
- **The SDK only creates plain CKB cells.** It keeps a typed cell's type
  script and data when spending: owner spends move the whole cell as one unit,
  and a recipient claim returns the capacity to the owner while handing the
  recipient the tokens. It doesn't split a UDT balance or merge cells.
- **Not audited.**

## Testnet deployment

This is the input-presence-authorization binary (`docs/spec.md` v2) — no
witness, no on-chain signature verification, much smaller than the
signature-based v1 binary it replaces (kept as superseded in
[`docs/deployment.md`](docs/deployment.md)).

| Field | Value |
|---|---|
| Network | CKB Testnet (Pudge) |
| `code_hash` | `0x7d7d5a86026e7c65e173db3d8915201d7879612ad4afcb28c7a4ae73288d5080` |
| `hash_type` | `type` (Type ID) |
| Cell dep | [`0xdcd67ea1d20bd96340a6d11e6082904320ede1f962f947a525df6ab3528ca4be`](https://pudge.explorer.nervos.org/transaction/0xdcd67ea1d20bd96340a6d11e6082904320ede1f962f947a525df6ab3528ca4be) index `0`, `dep_type = code` |
| Binary data hash | `0xa914eb9630eaf6b0b5668c3b65a17344152a9ea0de6618c45ced556c9e4110dd` |

Build and deploy steps for reproducing these hashes are in
[`docs/deployment.md`](docs/deployment.md). The binary is built with the
builder's file paths remapped out (`contracts/tranfr-lock/Makefile`), the
toolchain pinned in CI and dependencies pinned by the tracked `Cargo.lock`.
For commit `862e200`, GitHub Actions, a clean `ubuntu:22.04` container and
the development machine all built identical bytes (CI on a GitHub runner;
the container and the direct build on one development machine), and the deployed code cell
holds CI's own artifact (`docs/evidence/tranfr-lock-reproducible-build.txt`).
CI rebuilds it from scratch on every push and fails if its sha256 or data
hash differ from the values above.
The plain and UDT lifecycles have been re-run against this deployment with
fresh role addresses; the non-`secp256k1_blake160`-lock (multisig) case was
last run against the v2.1 source, before the plain-refund rule — see
[`docs/testnet-evidence.md`](docs/testnet-evidence.md).

## Repository structure

```
contracts/tranfr-lock/   Lock script (Rust, ckb-std): args parsing, both unlock paths, no witness of its own
tests/                   ckb-testtool integration and adversarial tests for the lock
reference/               Rust since-comparison (used by the lock) and golden vectors
sdk/                     TypeScript SDK on CCC (incl. the TS since-comparison); builds to sdk/dist
demo/                    Testnet web UI (React + Vite) on top of the SDK
scripts/                 Testnet deployment script
docs/                    Spec, security model, deployment record, epoch-length data, plan
```

## Using it

Requirements: Rust with the `riscv64imac-unknown-none-elf` target and clang
≥ 14 (for building the contract), and Node.js 20+ (`engines` and CI use 20; on Node 18 the demo's
`npm run e2e` can't load its TypeScript config).

```bash
npm install

npm run test:contract    # 51 Rust tests: lock unit + integration (incl. the Time Lock + Cheque composition eval), since-comparison
npm run test:sdk         # 62 SDK tests, incl. the TypeScript since-comparison
npm run build            # SDK -> sdk/dist (JS + .d.ts); the package entry points
npm run typecheck

npm run build:contract   # build/release/tranfr-lock
```

The SDK package (`tranfr`, built to `sdk/dist`) exposes `TranfrClient`:

```ts
import { TranfrClient } from "tranfr";

const tranfr = new TranfrClient(); // CKB testnet by default

// Create: returns an unfunded transaction; fund, sign and send it with any CCC signer.
const tx = await tranfr.createTranfr({ ownerLock, recipientLock, capacity, durationEpochs: 540n });
await tx.completeInputsByCapacity(signer);
await tx.completeFeeBy(signer);
await signer.sendTransaction(tx);

// Status, renew, reclaim, claim. Each builder adds a cell from whichever of
// the signer's addresses holds that role as the authorizing input, pays the
// fee, and signs (sdk/tests/client.test.ts covers every call here).
const status = await tranfr.getTranfrStatus(outPoint);
const renew = await tranfr.renewTranfr({ cell: status.cell, ownerSigner });
const reclaim = await tranfr.buildOwnerReclaim({ cell: status.cell, ownerSigner });
const claim = await tranfr.buildRecoveryClaim({ cell: status.cell, recipientSigner }); // throws before the deadline
await tranfr.client.sendTransaction(claim);
```

Demo:

```bash
cd demo && npm install && npm run dev
```

Both roles use a wallet connected through CCC on CKB testnet. The demo is
designed to work with any CCC-compatible wallet. On testnet it has been used
with real MetaMask extensions (13.57.0 as owner and 13.58.0 as recipient, two
different accounts in two browser profiles) to create and renew a policy, and
for the recipient to claim it after the deadline once the funding notice had
cleared. An owner reclaim has not been signed in MetaMask (see "Not yet
verified" below). Full lifecycles have run with scripted EIP-6963 test wallets
driving CCC's real MetaMask-path signer. JoyID and the other CCC wallets have
not been tried. The page never generates, asks for or stores a private key; the only
thing it writes to local storage is the list of tracked policies. Older
versions generated keys in the page. If any are left in this browser, the demo
keeps them, since they may be the only copy of keys that still hold testnet
CKB, and shows a notice: **Show keys** reveals them, and they are removed only
when the user clicks **Delete them** (`demo/e2e/wallet-mode.spec.ts`).

The owner connects their wallet, which funds and owns the policies they
create, and names the recipient by address. The recipient opens the demo
with their own wallet connected, tracks the policy by its transaction hash,
and claims after the deadline. Any of a wallet's addresses counts for a role
— CCC's MetaMask signer, for one, reports three CKB addresses for one
account — and the dashboard checks them all (`demo/e2e/multi-address.spec.ts`).
Renewing, reclaiming and claiming each need a little CKB in the acting
wallet, because an input from that wallet's own address is what authorizes
the spend. For the owner that means a plain CKB cell at the policy's owner
address itself, not just anywhere in the wallet; creating a policy sends its
change to that address, so one exists even when the wallet's funds were on its
other addresses (`demo/e2e/multi-address.spec.ts`). That change cell is at
least the smallest cell the owner's lock can hold, which depends on the lock:
61 CKB for a standard secp256k1 address, 63 CKB for the Omnilock address
CCC's MetaMask path uses. A similar check covers the recipient before claiming:
when their wallet controls the recipient address but that exact address holds
no spendable CKB, the dashboard says so, names the address and the least CKB
to send there, and keeps **Attempt claim** disabled until it is funded
(`demo/e2e/multi-address.spec.ts`).

It has two screens, following the `create-tranfr-policy` design prototype: a
**Create recovery policy** form (your wallet, recipient address, amount,
inactivity period) and a per-policy **dashboard** (lifecycle, protected
assets, countdown to the deadline, owner and recipient accounts,
owner/recipient controls, and an activity ledger). Deploying or opening a
policy moves to its dashboard; **Reset** in the topbar goes back to the form.

### Wallet mode

Tranfr is meant to sit inside a wallet, where the user is already signed in.
Wallet mode renders that flow: no connect step, just the recipient, the
amount and the inactivity period, with the signed-in account owning and
funding the policy and claiming any policy that names it recipient.

Turn it on with `?mode=wallet`, `VITE_WALLET_MODE=1`, or by having the host
inject itself before the app boots:

```js
window.__TRANFR_HOST__ = { name: "Acme Wallet", signer: myCccSigner };
```

`myCccSigner` is a `ccc.Signer` the host already has (a browser-extension
wallet, hardware wallet, or any other CCC-supported signer); the app never
sees a private key (`demo/e2e/wallet-mode.spec.ts`). With `?mode=wallet` and
no host injected, the page asks the user to connect a wallet through CCC
instead.

The signer is passed straight through to the SDK's renew/reclaim/claim
builders (`ownerSigner`/`recipientSigner`). Since authorization is delegated
(`docs/security-model.md`), any lock the host already uses works; see
`demo/src/host.ts` for the full interface.

### Deploying the demo

The demo is a static Vite SPA, deployed on Vercel from this repository.
`vercel.json` at the repo root holds the build config, and its commands run
from the project's **Root Directory**, which is `demo`:

| Setting | Value |
|---|---|
| Root Directory (Vercel project setting) | `demo` |
| Install | `npm ci` |
| Build | `npm run build` (`tsc --noEmit` then `vite build`) |
| Output | `dist` |
| Node | 20+ (`engines` in `package.json`) |

Only `demo/node_modules` is installed; the build is verified to work without
the repo root's.

One Vercel setting matters beyond this file. The demo imports the SDK from
`../../sdk/src`, which is outside the Root Directory, so **Settings → Build
and Deployment → "Include source files outside of the Root Directory in the
Build Step" must be enabled**. Without it the build fails to resolve
`../../sdk/src/index.js`. The alternative is to set Root Directory to the
repository root and change the three commands to `cd demo && npm ci`,
`cd demo && npm run build` and `demo/dist`.

The config also sets a SPA rewrite, immutable caching for `/assets/*`,
`nosniff`, `no-referrer`, a minimal `Permissions-Policy`, and
`X-Robots-Tag: noindex` — this is a testnet demo and should not be indexed.
`Cross-Origin-Opener-Policy` is `same-origin-allow-popups` so wallet-connector
popups still work, and no `X-Frame-Options` is set, so a wallet can embed the
page (see wallet mode above). There is deliberately no CSP yet: the wallet
connectors open popups, workers and WebSocket transports, and a wrong policy
would break connecting silently. Add one only with a connector tested against
it.

`.github/workflows/ci.yml` runs the SDK tests and the same demo build plus the
offline e2e specs on every push, so a broken commit shows up before the
deployed site is opened. Its contract job rebuilds the lock from scratch,
runs the Rust tests, and fails if the binary's sha256 or data hash differs
from the deployed one.

## Test coverage

- **Lock script:** the owner path succeeds with an owner-authorizing input
  present (before, at and after the deadline, with any `since`, even with a
  malformed deadline) and fails without one. The recipient path succeeds
  exactly at the deadline with a recipient-authorizing input present, and is
  rejected one step before it, with no such input, or with the wrong role's
  input alone. Prefix matching is checked at the boundary (a candidate
  differing only in the last byte, or matching only the first 19 bytes, both
  fail). Ratio edge cases are covered (equal ratios with different
  denominators, 16-bit maximum denominators, epoch 0, the maximum epoch). The
  recipient path rejects degenerate `(0, 0)` fractions, relative or
  other-metric `since`, and early inputs hidden in a multi-input group. For
  typed cells it checks the recipient-path capacity refund: a claim with no
  refund or an underpaid one fails, an exact refund passes, multiple typed
  inputs in one group sum into the single positional refund output, a plain
  claim is unaffected, and a mixed typed/plain group only needs the typed
  part refunded. It also checks the cross-lock-group invariant (issue #1):
  two separate recipient-path groups sharing the same owner cannot both
  count the same refund output — each group's refund is anchored to a
  position only that group can claim. The refund itself must be plain CKB:
  an owner-locked refund carrying a type script is rejected, including when a
  plain one sits elsewhere in the transaction and when only one of two groups
  is affected. All tests run under `ckb-testtool`;
  none involve a signature — this lock verifies none.
- **Composition evaluation:** a `ckb-testtool` suite
  (`tests/src/composition.rs`) that runs the real deployed Time Lock and Cheque
  (RFC 0039) testnet binaries, vendored under `contracts/deployed/`. It confirms
  the vendored binaries' data hashes, exercises both role assignments, and
  asserts why the composition can't implement Tranfr for plain CKB: the
  recipient claim and the swapped-role owner reclaim are each rejected with
  Cheque error 8 (`SenderCapacityNotSame`), and the owner is locked out for 6
  epochs (error 11). See [`docs/composition-evaluation.md`](docs/composition-evaluation.md).
- **Shared comparison:** one test suite run against both the Rust and
  TypeScript ports, plus byte-for-byte golden vectors for the args encoding.
- **SDK:** eligibility boundaries, status decoding, deadline arithmetic,
  asserting the built transaction's authorizing input matches the signer's
  own lock, acceptance of (and a warning for) non-secp256k1 and known-unsafe
  locks, type-script preservation, and the typed-cell claim that refunds the
  capacity to the owner and funds the recipient's token cell.

**On testnet:** the full lifecycle (create, extend, owner reclaim before and
after the deadline, a recipient claim refused early both by the SDK and by
the node itself, and a recipient claim after the deadline paid to the
recipient) was run with SDK-built transactions against the deployed
input-presence-authorization lock, plus the typed-cell (UDT) lifecycle and a
full round trip with the owner role held by a 1-of-1 CKB multisig lock
instead of a plain `secp256k1_blake160` key — the evidence that
authorization is genuinely delegated, not just permissive in theory. Every
transaction hash is in [`docs/testnet-evidence.md`](docs/testnet-evidence.md).
The prior (signature-based, v1) evidence in that same file is kept only as a
historical record.

The demo UI was also clicked through on testnet against the current
deployment with Playwright (`demo/e2e/lifecycle.spec.ts`), using two wallets
connected through the CCC connector, one per role, each in its own browser:
the owner's wallet creates, renews and reclaims; the recipient's wallet
tracks a policy and claims it after the deadline. Both wallets are test
wallets that CCC drives the way it drives MetaMask, so both roles were
Omnilock addresses (transactions in
[`docs/testnet-evidence.md`](docs/testnet-evidence.md)). A later live run
with fresh test wallets went through the new create flow and ended in a
recipient claim:
- The owner wallet was funded only on another address, and create sent its
  change to the owner address.
- The recipient's dashboard kept **Attempt claim** disabled behind the funding
  notice, even after the deadline, until the named recipient address was
  funded.
- The claim then committed.

Real MetaMask (13.57.0 and 13.58.0, one account per role) created, renewed
and, as the recipient, claimed a policy on testnet through the deployed demo.
The recipient's dashboard kept the claim disabled behind the funding notice,
before and after the deadline, until the named address was funded. The
owner's address already held CKB, so that run did not exercise
change-to-owner on create; the test-wallet run above did. Transactions,
screenshots of the signing prompts, and the confusing parts of the wallet
flow are in [`docs/testnet-evidence.md`](docs/testnet-evidence.md).

**Not yet verified:** an owner reclaim signed in real MetaMask; JoyID or any
other CCC wallet besides MetaMask; a rebuild by a third party (the only rebuilds so far are this project's own CI and development
machine), and an external audit.

## Roadmap

| Status | Item |
|---|---|
| Done | Lock script, adversarial test suite, testnet deployment (signature-based, superseded) |
| Done | TypeScript SDK and testnet demo |
| Done | Specification and security model |
| Done | Full lifecycle on testnet with SDK-built transactions, signature-based lock ([evidence](docs/testnet-evidence.md), superseded) |
| Done | Demo UI click-through on testnet (Playwright, EIP-6963 test wallet), signature-based lock |
| Done | Rewrite: input-presence authorization replaces signature verification (`docs/spec.md` v2) — removes the secp256k1/witness restriction, shrinks the binary |
| Done | Redeploy the input-presence-authorization binary to testnet |
| Done | Re-run the plain, UDT, and non-secp256k1-lock lifecycles on testnet against the new deployment ([evidence](docs/testnet-evidence.md)) |
| Done | Fix the typed-cell refund rule's cross-lock-group gap (issue #1): anchor each group's refund to a position unique to that group instead of scanning outputs transaction-wide; redeployed and re-verified on testnet |
| Done | Both roles use wallets connected through CCC; demo click-through on testnet with two wallets ([evidence](docs/testnet-evidence.md)) |
| Next | Try JoyID and the other CCC wallets |
| Before mainnet | Immutable deployment (`data1`, or a locked Type ID cell); build reproduction by a third party; external audit |
| Future | Multi-recipient/threshold recovery |

## References

- [CKB RFC 0017: Transaction valid since](https://github.com/nervosnetwork/rfcs), the `since` encoding and epoch-with-fraction semantics
- [`nervosnetwork/ckb-system-scripts`](https://github.com/nervosnetwork/ckb-system-scripts): `check_since` (`c/common.h`) and `epoch_number_with_fraction_cmp` (`c/utils.h`), which the `since` logic ports
- [`ckb-devrel/ccc`](https://github.com/ckb-devrel/ccc): the SDK foundation and wallet connector
- [`nervosnetwork/ckb-script-templates`](https://github.com/nervosnetwork/ckb-script-templates): contract scaffold

## License

[ISC](LICENSE).

## Acknowledgements

Thanks to community reviewer Tianji for identifying the commit-bound expiry
race in the earlier design, which led to v1's unconditional owner path.
