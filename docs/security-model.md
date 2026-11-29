# Tranfr — Security Model (v2)

This document explains what Tranfr protects against, what it relies on, why the lock is designed the way it is, and where its limits are. The byte-level rules are in `docs/spec.md`; this document cites its sections rather than restating them.

**Tranfr has not been audited.** It is a proof of concept deployed on testnet only. Don't use it with real funds.

## 1. What Tranfr protects against

Tranfr addresses **owner inactivity**: lost keys, incapacity, or death. The owner keeps full control while active. If the owner doesn't renew before a deadline, a single pre-chosen recipient can claim the funds.

It does **not** protect against theft of the owner's key (or, in this version, theft or compromise of whatever wallet cell the owner uses to authorize a spend — §2.4). The owner path is unconditional (§4.1), so anyone who can spend as owner controls the cell immediately, before or after the deadline. Tranfr is a recovery mechanism, not a vault or a delay on spending.

## 2. Trust assumptions

### 2.1 Script upgrade authority (most important)

The testnet deployment uses Type ID (`hash_type = type`, `docs/spec.md` §8). Tranfr cells reference the script by the code cell's type hash, not by the hash of its code. The code cell is locked by the deployer's key (`scripts/deploy.ts`), so **whoever holds the deployer key can replace the binary for every existing Tranfr cell**, including with one that lets anyone spend them.

For a testnet proof of concept this is deliberate: it allows fixes without migrating cells. A mainnet deployment must remove this power, by one of:

- deploying with `hash_type = data1` (cells pin the exact binary, so it can never change), or
- moving the Type ID code cell to an unspendable lock after a final release, or
- putting it under a published multisig or governance process, with that trust stated plainly to users.

Until then, users of a Type ID deployment are trusting the deployer completely.

### 2.2 CKB consensus

Tranfr relies on CKB consensus to:
- run the lock script on every spend of a Tranfr cell, and compute each input's and output's lock hash correctly (the lock itself never hashes anything — it only compares hashes CKB already produced);
- reject a transaction unless the including block's epoch is at or past each input's absolute `since` (RFC 0017). This is what turns the recipient's self-declared `since` into a real lower bound on time (`docs/spec.md` §5).

### 2.3 No on-chain cryptography

Unlike v1, this version's lock performs no signature verification and reads no witness of its own. It authorizes a spend purely by comparing lock-hash prefixes that CKB itself already computed (`docs/spec.md` §3). The binary is correspondingly much smaller, and there is no secp256k1/blake2b signing path to audit on the contract side. See §2.4 for what replaces it as the actual authorization mechanism.

### 2.4 Authorization is delegated

This is the central trust shift from v1. The lock no longer verifies that *the person building the transaction* controls the owner or recipient key; it only checks that an input *authorized by some other lock* — whichever lock CKB already let spend that input — is present, and trusts that presence as proof of the role. Concretely:

- **A role's security is exactly the security of whatever lock its holder picked for their own wallet cell.** If the owner's wallet uses a hardware-backed multisig, the owner role inherits that security. If the owner's wallet is `always-success` (anyone can spend it), the owner role is `always-success` too — **anyone can act as owner**, not just the intended person. The same holds, less obviously, for **anyone-can-pay** addresses (the ACP lock, and Omnilock with its ACP flag): anyone can spend such a cell without a signature as long as they return at least its capacity to the same lock, so including one as an input costs an attacker nothing. CCC's CKB-key signers list a wallet's ACP addresses among its own, so this is a realistic mistake, not a contrived one.
- **The lock cannot see or enforce which kind of lock a role uses.** It has no equivalent of v1's `assertSecp256k1Lock` restriction, because there is no restriction to enforce: any lock is structurally valid as owner or recipient now. The SDK's `unsafeLockReason` recognizes `always-success`, anyone-can-pay and Omnilock-in-ACP-mode locks, and `createTranfr` and `renewTranfr` (for a new recipient) **refuse** such a role lock unless the caller sets `allowUnsafeLock` (then they only warn). Spends never refuse: the holder of a policy that already names such a lock must still be able to reclaim it, and the demo tells them to. This is best effort, not a guarantee: a lock the SDK doesn't recognize isn't thereby safe, and a cell built without the SDK gets no check at all.
- **This also means a role is no longer tied to a single keypair.** Any lock CKB can run — a multisig, JoyID, a hardware wallet's own scheme — works as owner or recipient, as long as its holder can place a matching input in the transaction. `docs/testnet-evidence.md` records a run where the owner role is held by a 1-of-1 CKB multisig lock rather than a plain `secp256k1_blake160` key, as evidence this actually works end to end.

## 3. Roles and key compromise

| Event | Effect | Mitigation |
|---|---|---|
| Owner's wallet key lost | Owner can't renew or reclaim (no input they control can match the owner prefix). The recipient can claim once the deadline passes. | This is the intended recovery case. |
| Owner's wallet key stolen | Attacker can place an owner-authorizing input and control the cell immediately, or renew it with themselves as recipient. | None within Tranfr (§1). Treat the owner's wallet key like any wallet key. |
| Owner's or recipient's wallet lock is itself unsafe (`always-success`, anyone-can-pay, Omnilock in ACP mode) | **Anyone** can authorize a spend in that role: as owner at any time, as recipient once the deadline passes. | The SDK refuses such a lock when a role is named (`allowUnsafeLock` overrides); the demo warns the holder of an existing policy to reclaim or change the recipient. Locks the SDK doesn't recognize must be caught by whoever reviews the cell's args. |
| Recipient's wallet key lost | Recipient can never claim. Funds stay under owner control. | Owner renews with a new recipient (`renewTranfr`). |
| Recipient's wallet key stolen | Attacker can claim after the deadline, unless the owner acts first. | Owner renews with a new recipient before the deadline. |
| Deployer key stolen | Attacker can replace the script for all cells (§2.1). | Make the deployment immutable before mainnet. |
| Owner and recipient are the same key | The owner path is checked first and returns as soon as an input matches the owner prefix, so the recipient path is never reached. The shared identity has unconditional owner authority; the recipient role adds nothing. | `tests/src/tests.rs`: `test_same_identity_as_owner_and_recipient_takes_the_owner_path`. |

## 4. Design decisions

### 4.1 Why the owner path is unconditional

CKB's `since` field can only express a **lower bound** ("not before X"). There is no native way for an input to say "only valid *before* the deadline." An earlier Tranfr design (described in the old README) tried to enforce "the owner may only act before the deadline." That needed a multi-step `BEGIN_OWNER_OP` / `PENDING_OWNER_OP` state machine and header dependencies, so that an owner transaction signed before the deadline but broadcast after it couldn't sneak through.

v1 dropped the requirement instead of engineering around it, and v2 keeps that: the owner can always act, so there is no "before the deadline" condition to race against, and no upper-bound check to get wrong. The recipient path needs only a lower bound, which is exactly what `since` enforces, and it is checked against the chain at inclusion time, not at signing time.

The consequence is deliberate: after the deadline, both owner and recipient can spend (§6.1). An owner who is still active can always keep or recover their funds. Recovery is for owners who don't act.

### 4.2 Why the recipient path rejects relative and other-metric `since`

The gate (`docs/spec.md` §5) accepts only an input `since` that is **absolute** and **epoch-with-fraction**, matching the deadline's own encoding. Everything else is rejected outright, never compared by another rule:

- **Different metrics measure different things.** A block number, a timestamp, and a packed epoch fraction are not comparable quantities; comparing their raw values compares nothing meaningful. Even where an accidental magnitude relationship might make a particular comparison harmless, the script must not depend on that.
- **A relative `since` is anchored to the input cell's commitment block**, not to a fixed point, so it doesn't name a point in time comparable with an absolute deadline. (A relative value at least as large as the deadline's would in practice only ever be stricter, but rejecting it keeps the rule simple and the reasoning local.)
- **A malformed `deadline_since`** (wrong flags) also fails the gate, so such a cell can never be claimed by the recipient. The owner path still works, so funds are not stuck.

### 4.3 Exact boundary semantics

- A claim is valid when the input's `since` is **greater than or equal to** the deadline: equality passes.
- Fractions are compared by value, so `(E, 1, 2)` equals `(E, 500, 1000)`.
- `(E, 0, 0)` means the start of epoch `E` and is normalized to `(E, 0, 1)` on both sides. Without that, a raw `(E, 0, 0)` would compare equal to every point in epoch `E` and allow a claim up to a full epoch early. This was found by testing, not visible in the RFC (`reference/README.md`).
- Consensus admits the claim in the first block whose epoch is at or past the input's `since`, so in practice the earliest possible claim is the first block at or after the deadline.

These are covered by the boundary tests: 16-bit-maximum denominators, epoch 0, the maximum 24-bit epoch, near-equal ratios such as 1/3 vs 332/1000 and 334/1000, and degenerate fractions in both positions.

### 4.4 Every input in a group is checked against the deadline

CKB runs a lock once per group of inputs with identical lock scripts, args included. Two cells with the same owner, recipient and deadline form one group. If only the first input's `since` were checked, a recipient could pair one mature input with a second, unmatured one and claim both early. The script checks every input in the group (`docs/spec.md` §6). This gap was found and fixed during v1's step 8 audit, and the check is unchanged in v2.

### 4.5 Authorization scans the whole transaction, not the script group

The owner/recipient prefix match (`docs/spec.md` §3, §6) looks at every input in the *transaction*, not just this script's own group. This is deliberate: the wallet cell that authorizes a spend has no reason to share Tranfr's lock, so restricting the search to the group would make the authorizing input impossible to place. The tradeoff is that a single authorizing input can authorize spends across *every* Tranfr lock group in the same transaction that shares its prefix — intended behavior (one owner signing one transaction that touches several of their own Tranfr cells), and it means the lock cannot distinguish "this input belongs to this cell's claim" from "this input happens to be present." Authorization itself is harmless to share this way: either role being present at all is sufficient, so one input satisfying several groups isn't a double-count of anything. The refund rule is different, because it has an amount to double-count — see §4.6.

### 4.6 The refund rule is anchored to a position, not scanned transaction-wide

A typed cell's recipient-path refund (`docs/spec.md` §5.1, §5.2) needs an output that actually carries capacity to the owner, and *that* is where a transaction-wide scan breaks down: amounts can be double-counted in a way presence cannot. If each script group searched every output in the transaction for one locked to the owner prefix and summed whatever it found, two recipient-path groups sharing an owner could each find and count the *same* output — each group's check passes locally, but the owner is paid once for two obligations (issue #1).

The fix is to anchor each group's refund to a single position that only that group can claim: the output at this group's own first input's global transaction index (`own_group_first_input_index`, found via `load_script_hash()` against every input in the transaction). Every input belongs to exactly one script group, so this index is unique per group — no two groups can ever point at the same anchor output, which closes the double-count regardless of how many recipient-path groups share an owner in one transaction. The anchor output must be locked to the owner prefix, carry no type script, and carry capacity at least the group's own summed typed-input capacity; nothing elsewhere in the transaction is consulted.

This is compatible with every transaction the SDK already builds: `buildRecoveryClaim` always spends exactly one Tranfr cell, places it as input 0, and (for a typed cell) places the owner refund as output 0 — already the anchor position by construction, so no SDK change was needed for this fix.

## 5. What the lock does not enforce

The lock answers one question: "is this spend authorized?" Everything else about the transaction is up to whoever builds it.

### 5.1 Any lock can hold a role — including an unsafe one

v1 restricted owner and recipient to standard `secp256k1_blake160_sighash_all` locks, because the lock recovered a signature itself and could only compare against that one implied lock shape. v2 has no such restriction, because it does not recover anything — it only checks for a matching input (`docs/spec.md` §3, §2.4 above). This is strictly more capable (a multisig, JoyID, or hardware wallet's own lock can now hold a role) and strictly more dangerous (an owner or recipient lock that anyone can satisfy hands that role to everyone). The lock cannot tell these apart; neither can the SDK beyond its best-effort `unsafeLockReason` check (§2.4). Readers and builders of Tranfr cells must check a cell's args against what they know about the named roles' actual locks, the same way §5.3 already requires checking the deadline.

### 5.2 Type scripts and cell data

A typed cell — one carrying a type script, such as a UDT — holds CKB capacity only so the token cell can exist. The two unlock paths treat that capacity differently:

- **Owner path:** the lock ignores the type field entirely. The owner can move a typed cell wholesale — capacity and tokens together. Keeping the token intact is the transaction builder's job; a builder that dropped the type script would, depending on the asset's rules, destroy the asset.
- **Recipient path:** the lock requires the typed cell's capacity to be refunded to the owner (`docs/spec.md` §5.1). Without this, a recipient claiming a typed cell would take both the tokens and all the backing CKB, so an owner who deliberately left only tokens would also be handing over the capacity. The lock sums the capacity of the typed inputs in the group and requires the output at this group's own anchor position (§4.6) — locked to `owner_lock_hash_prefix` — to carry at least that much (`ERR_INSUFFICIENT_OWNER_REFUND` otherwise), and requires that output to be plain CKB with no type script (`ERR_TYPED_OWNER_REFUND` otherwise). The last part matters because the claimer builds the refund: a type script of their choosing — say, one whose code they control via Type ID and later swap for code that always fails — could leave the owner holding capacity they can never spend. Beyond that the lock checks *only* the refund — not the token's type, amount, or destination; routing the tokens to the recipient is still the builder's job.
- **Cross-lock-group invariant (issue #1), fixed:** an earlier revision summed owner-locked outputs *transaction-wide* while summing typed-input capacity only *within one script group*, so two recipient-path groups sharing an owner could each pass by counting the same owner-locked output. The refund check is now anchored to a position unique to each group (§4.6) instead of scanned transaction-wide, so this is no longer possible; `tests/src/tests.rs`'s `two_recipient_groups_sharing_an_owner_cannot_double_count_a_refund` exercises exactly this scenario against the real lock.

The SDK matches this for the single-group case it builds. `renewTranfr` and `buildOwnerReclaim` (owner path) copy the input's type script and data unchanged into their single output, changing only the lock. `buildRecoveryClaim` on a typed cell instead produces two outputs: the cell's whole capacity back to the owner as plain CKB, and a new token cell (same type and data) to the recipient, whose capacity the recipient funds from their own cells. Because only a 20-byte prefix of the owner's lock hash is stored on chain, `buildRecoveryClaim` needs the owner's lock passed in (`ownerLock`) and checks its prefix before building.

Running a type script needs its code as a cell dep, and the signer's signature covers the cell deps, so they can't be added after the SDK signs. Callers pass them as `cellDeps`, and the SDK refuses to build a spend of a typed cell without them.

Two limits remain. The SDK moves tokens as one unit: there's no splitting a UDT balance or merging cells. And `createTranfr` only creates plain CKB cells; wrapping an existing typed cell in Tranfr has to be built by hand.

### 5.3 Cell creation is unchecked

A lock never runs when a cell is created. Anyone can create a "Tranfr cell" with any owner, recipient and deadline values, including a malformed deadline, a prefix for a role they don't control, or (§5.1) a role deliberately given an unsafe lock. A recipient shouldn't assume a cell is claimable just because it names them. Check it with `getTranfrStatus`, which decodes the args and evaluates the deadline with the same comparison the script uses — though it cannot tell you whether the owner or recipient prefix corresponds to a lock anyone sane would call "theirs."

### 5.4 Fees and minimum capacity

Because the lock requires an authorizing input to be present regardless of whether the transaction needs more capacity, every renew/reclaim/claim brings in one plain cell (no type script, empty data) locked *exactly* to the role's own address — whichever of the signer's addresses matches the stored prefix, found with an exact-lock search — and the fee is paid from the signer's cells, with the change returned to that same role address (so a role held by a non-recommended address keeps a cell to authorize its next spend), not deducted from the Tranfr cell's own capacity. The renewed, reclaimed, or claimed cell therefore keeps its full original capacity — unlike v1, where the fee was deducted from the Tranfr output itself. A Tranfr cell occupies at least 89 CKB (`docs/spec.md` §2); callers no longer need extra headroom above that just to cover a spend's fee, but the owner/recipient signer does need at least one small cell of their own to serve as the authorizing input.

## 6. Timing and liveness

### 6.1 After the deadline it is a race

Once the deadline passes, the owner path and recipient path are both valid, and their transactions spend the same cell. Whichever is committed first wins and the other becomes invalid. An active owner can still renew or reclaim after the deadline, so a recipient's claim is only guaranteed against an owner who stays inactive. This follows from §4.1 and is intended.

### 6.2 Signed but unbroadcast owner transactions

An owner-signed transaction has no expiry: it stays valid for as long as the cell it spends is unspent. Anyone who obtains a signed but unbroadcast renewal can broadcast it later, for example to push the deadline out just as the recipient is about to claim. Owners should broadcast what they sign and not leave signed transactions lying around.

`renewTranfr` computes the new deadline from the chain tip when the transaction is built, not when it is committed. Without an explicit duration it renews for the cell's own period (its deadline minus the epoch of the block that created it), never less than the 90-day default, so a heartbeat can't silently shorten a longer period. A duration that would move the deadline earlier is refused unless the caller sets `allowEarlierDeadline`.

### 6.3 Epoch granularity and drift

Deadlines are in epochs. An epoch is about 4 hours but its wall-clock length varies with difficulty adjustment. The default of 540 epochs was measured at roughly 90 days on both networks (`docs/epoch-length.md`). Any "days remaining" figure is an estimate; the demo derives it from the live epoch rate over the last ~2000 blocks. The on-chain rule is always the epoch comparison, never wall-clock time.

### 6.4 No notification

Nothing reminds the owner to renew or tells the recipient a cell is claimable. The whole security boundary is the lock script, and any reminders are up to the user.

## 7. Non-goals and limitations

- Single recipient only: no social or threshold recovery.
- No restriction on what lock a role uses (§5.1) — more flexible than v1, but the lock cannot distinguish a deliberately-shared or unsafe lock from a genuinely exclusive one.
- The SDK creates only plain CKB cells. Owner spends move a typed cell whole; a recipient claim returns the capacity to the owner and keeps the tokens (§5.2).
- No protection against compromise of whichever wallet a role actually uses (§1, §2.4).
- No off-chain notification (§6.4).
- Testnet only, with an upgradeable deployment (§2.1).
- **Not audited.**

## 8. Verification status

**Done:**
- Contract: unit tests plus an adversarial integration suite under `ckb-testtool`, covering both paths via input presence rather than signatures — owner/recipient authorization with and without a matching input, prefix-matching edge cases (a near-miss in the last byte, a match on only the first 19 bytes), the deadline boundaries, `since` metric and relative rejection, multi-input groups, and the typed-cell refund rule (none/underpaid/exact/mixed/multiple-typed-input cases, the plain claim, a typed owner refund rejected even with a plain one elsewhere or in a second group, and — the issue #1 fix — two separate recipient-path script groups sharing an owner, confirmed unable to double-count the same refund output).
- `since` comparison: unchanged from v1, one shared test suite run against both the Rust and TypeScript ports.
- Args codec: golden vectors checked byte-for-byte in both languages, now for the 48-byte/20-byte-prefix layout.
- SDK: unit tests against a fake RPC client, asserting the resulting transaction's authorizing input matches the signer's own lock (rather than recovering a signature, as v1's tests did).

- Testnet: the input-presence-authorization binary is deployed (`docs/deployment.md`, `docs/spec.md` §8), and the full lifecycle has been run against it and recorded in `docs/testnet-evidence.md` — the plain lifecycle (create, renew, both reclaim timings, an early claim refused client-side and rejected by the node, a claim after the deadline), the typed-cell (UDT) lifecycle, and a full round trip with the owner role held by a 1-of-1 CKB multisig lock rather than a plain `secp256k1_blake160` key, confirming delegated authorization end to end on a live chain, not just in `ckb-testtool`. v1's testnet evidence predates this mechanism entirely and is kept only as a historical record.

- Demo with a real wallet: real MetaMask (one account per role) created, renewed and claimed a policy on testnet (`docs/testnet-evidence.md`).
- Rebuild: GitHub CI rebuilds the contract from source on a separate runner and fails unless it reproduces the deployed sha256 and data hash.

**Not yet done:**
- An owner reclaim signed in real MetaMask; JoyID and the other CCC wallets.
- A rebuild by a third party (so far only this project's CI and development machine).
- An independent security audit.
