# Tranfr — Protocol Specification (v2)

Status: **final for v2.2.** Matches the `tranfr-lock` contract in `contracts/tranfr-lock/`. v2 replaces v1's signature-verifying lock with an input-presence-authorization lock; v2.1 fixes the cross-lock-group refund-accounting gap (issue #1) by anchoring the refund check to a position instead of scanning transaction-wide; v2.2 requires that refund to be plain CKB (`ERR_TYPED_OWNER_REFUND`): see §1, §5.1, and `docs/security-model.md` for what that changes. The current deployment, matching this binary, is recorded in `docs/deployment.md` and §8.

See `docs/security-model.md` for the reasoning behind these rules, the trust assumptions, and the known limitations.

## 1. Mechanism summary

A Tranfr cell is locked by a single custom lock script with two independent unlock paths. **Authorization is delegated**: the lock verifies no signature and has no witness of its own. A spend is authorized by the *presence*, elsewhere in the transaction, of an input whose own lock hash starts with a stored prefix — so the security of a role is exactly the security of whatever lock its holder already uses (`docs/security-model.md`).

- **OWNER path**: unconditional. If any input anywhere in the transaction has a lock hash whose first 20 bytes equal `owner_lock_hash_prefix`, the owner can spend the cell at any time, for any reason (reclaim, renew, change recipient). No time check is ever applied to this path.
- **RECIPIENT path**: conditional on a deadline embedded in the cell's own lock args, and on an input anywhere in the transaction matching `recipient_lock_hash_prefix`. The recipient can only spend the cell once the transaction's declared `since` value for each of its Tranfr inputs is at or past that deadline (§5). On a **typed** cell (one carrying a type script, such as a UDT), the recipient keeps the tokens but the cell's CKB capacity must be returned to the owner (§5.1); a plain CKB cell is taken in full, as before.

There is no separate on-chain "heartbeat" transaction type. Renewal is an ordinary owner-path spend that recreates the cell with a new deadline (and optionally a new recipient).

## 2. Lock script args

Fixed-width, 48 bytes total. No molecule schema: the layout is small and fixed, so it is hand-parsed.

| Field | Offset | Size | Description |
|---|---|---|---|
| `owner_lock_hash_prefix` | 0 | 20 bytes | First 20 bytes of the `blake2b256` script hash of the owner's own lock — whatever lock the owner's wallet already uses (§1). |
| `recipient_lock_hash_prefix` | 20 | 20 bytes | First 20 bytes of the `blake2b256` script hash of the recipient's own lock. |
| `deadline_since` | 40 | 8 bytes | A CKB `since` value (RFC 0017 encoding, little-endian u64): the earliest point at which the recipient path becomes valid. **Must** be absolute + epoch-with-fraction (§4). Any other encoding makes the recipient path permanently unusable for that cell; the owner path is unaffected. |

Total args length: **48 bytes exactly**. The script rejects any other length (`ERR_ARGS_LEN`, §7). Minimum cell capacity: 8 (capacity) + 32 (lock code_hash) + 1 (lock hash_type) + 48 (lock args) = **89 CKB**.

20-byte prefixes, not full 32-byte hashes, are used here: unlike v1 (`docs/spec.md`'s prior revision), this version only needs to recognize *which* role authorized a spend by comparing against other inputs' own lock hashes (also computed by CKB, truncated the same way), not to recover and compare a signer's implied lock from scratch. The 12-byte saving per role keeps the args — and the minimum cell capacity — smaller. The truncation does cost collision margin relative to a full hash, but the margin stays large: role matching uses a 160-bit prefix, the same margin as the standard CKB lock (`secp256k1_blake160` identifies its owner by a 160-bit hash too). A targeted collision — finding a lock that matches a given victim's prefix — is infeasible (about 2^160 work). A precomputed colliding pair (about 2^80 work, by the birthday bound) would need very large effort and also a victim who accepts an attacker-supplied address as their own owner or recipient (`docs/security-model.md`).

A lock script never runs when its cell is *created*, only when it is spent. Nothing on chain checks these args at creation time: anyone can create a cell with any owner, recipient, or deadline value. Readers must validate a cell's args rather than trust that a cell was built by the SDK.

## 3. Unlock logic

No witness, no mode byte: the lock reads only the script args and the transaction's own inputs/outputs. In order:

1. **Owner path.** Pass if any input in the transaction has a lock hash whose first 20 bytes equal `owner_lock_hash_prefix`. No other condition.
2. **Recipient path.** Otherwise, pass only if all of these hold:
   - Some input in the transaction has a lock hash matching `recipient_lock_hash_prefix`.
   - Every input *in this script's group* has an absolute epoch-with-fraction `since` at or after `deadline_since` (§5), using the existing comparison, including degenerate-fraction normalization.
   - The typed-cell refund rule holds (§5.1).
3. Otherwise, fail (`ERR_NO_AUTHORIZING_INPUT`).

Consequence: **a role's security is exactly the security of whatever lock its holder chose.** A hash prefix collision aside (infeasible at 160 bits, §2), nothing stops an owner or recipient from using a multisig, JoyID, or any other lock CCC (or any wallet) can produce and spend from — but equally nothing stops them from using a lock anyone can satisfy (`always-success`, or an anyone-can-pay address, whose cells anyone can include by topping them up), which hands control of the cell to everyone, not just them (`docs/security-model.md`).

## 4. `deadline_since` encoding (RFC 0017 epoch-with-fraction, absolute)

```
bit 63       : relative flag  — MUST be 0 (absolute)
bits 61–62   : metric type    — MUST be 01 (epoch-with-fraction)
bits 56–60   : reserved       — MUST be 0
bits 0–55    : value
```

So the top byte of a valid `deadline_since` is exactly `0x20`.

Epoch-with-fraction value packing within the low 56 bits:

```
bits 0–23    : epoch number (E)
bits 24–39   : epoch index  (I)
bits 40–55   : epoch length (L)
```

The value denotes the point `E + I/L` epochs. RFC 0017 requires `I < L`, or `I = L = 0`, which means the start of epoch `E` (§5).

**Why epoch-with-fraction rather than timestamp-median:** RFC 0017 doesn't state whether the timestamp metric is in seconds or milliseconds. Epoch-with-fraction is a consensus-native counter with no unit ambiguity between the script and the SDK. The cost is coarser wall-clock precision, since an epoch is about 4 hours and drifts with difficulty adjustment (`docs/epoch-length.md`).

**Why absolute rather than relative:** a relative `since` is measured from the commitment block of the input cell itself, not from a fixed point. Every renewal would silently re-anchor it, so "the recipient may claim from epoch X" could never be stated as a fixed on-chain fact, and status tools would need each cell instance's commitment block to compute it.

## 5. Recipient-path gate and comparison semantics

For every input in the script group (not just the first, §6), the script reads that input's own `since` and requires:

```
eligible = (input_since.relative_flag == 0)                      // else ERR_RELATIVE_SINCE
        && input_since.flags   == 0x20  (absolute, epoch-fraction) // else ERR_SINCE_NOT_ELIGIBLE
        && deadline_since.flags == 0x20                           // else ERR_SINCE_NOT_ELIGIBLE
        && epoch_fraction_gte(normalize(input_since), normalize(deadline_since))
```

where `normalize` maps a degenerate `(I = 0, L = 0)` fraction to `(0, 1)`, and

```
epoch_fraction_gte((E1, I1, L1), (E2, I2, L2)) =
    E1 > E2  ||  (E1 == E2 && I1 * L2 >= I2 * L1)
```

**Boundary semantics:**
- **Equality is eligible.** An input `since` exactly equal to the deadline passes.
- **Equal ratios with different denominators are equal.** `(E, 1, 2)` and `(E, 500, 1000)` compare equal; values are compared by cross-multiplication, never as raw packed integers and never via floating point.
- **Degenerate fractions are normalized on both sides.** Without normalization, the cross-multiplication treats a raw `(E, 0, 0)` as equal to every fraction in epoch `E`, which would let a recipient claim up to a whole epoch early. Normalizing both operands closes this; it was found by testing, not visible from the RFC text (`reference/README.md`).
- **No fallback.** A relative or other-metric `since` is rejected outright, never compared by some other rule.

The `since` value is chosen by whoever builds the transaction, but consensus only admits a transaction into a block whose epoch is at or past every input's absolute `since`. Requiring `since ≥ deadline` therefore means the claim can't be committed before the chain actually reaches the deadline. The check runs against the chain at inclusion time, not at signing time.

The comparison is implemented once in `reference/since-cmp-rs` (Rust, used by the contract) and once in `sdk/src/since-cmp.ts` (TypeScript, used by the SDK). Both are ports of `epoch_number_with_fraction_cmp` and `check_since` from `nervosnetwork/ckb-system-scripts`, with the same test suite. This part of the design is unchanged from v1.

### 5.1 Typed cells: the capacity returns to the owner

A typed cell — one carrying a type script, for example a UDT — needs CKB capacity only so the token cell can exist on chain. Without this rule, a recipient claiming such a cell would take both the tokens and all of that backing CKB, so an owner who deliberately left only tokens would also be giving away the capacity.

On the **recipient path only**, after the authorizing-input and `since` checks pass, the script:

1. sums the capacity of every input **in this script group** that carries a type script (`typed_input_capacity`), as a `u128` (via `checked_add`, `ERR_OVERFLOW` on overflow);
2. if that sum is zero (no typed input — a plain claim), the rule is satisfied and the recipient takes everything, exactly as before;
3. otherwise locates this group's own first input's transaction-wide index (`own_group_first_input_index`: the lowest `Source::Input` index whose lock hash equals this script's own hash, via `load_script_hash()`), and requires the **single output at that same index** (`Source::Output`) to be locked to `owner_lock_hash_prefix` with capacity at least `typed_input_capacity`, failing with `ERR_INSUFFICIENT_OWNER_REFUND` otherwise;
4. requires that owner-locked anchor output to be **plain CKB, with no type script** (`load_cell_type_hash(refund_index, Source::Output)` must be `Ok(None)`), failing with `ERR_TYPED_OWNER_REFUND` otherwise. Its data is not checked. Without this, the claimer could pay the refund into a cell carrying a type script of their choosing — for example one whose code they control through a Type ID and later replace with code that always fails — leaving the owner with capacity they can't spend.

Notes and limits:

- **The owner path is unchanged.** The owner can still spend a typed cell wholesale — capacity and tokens together — with no refund (`docs/security-model.md` §4.1). This rule applies to the recipient path only.
- **The lock enforces the capacity refund, and that the refund is plain CKB — nothing else.** It does not check the token output itself — not the type script carried forward, the amount, or that the tokens reach the recipient. Preserving the tokens into a recipient-locked output is the transaction builder's job (the SDK's `buildRecoveryClaim`), exactly as the lock leaves every other output shape to the builder (§6).
- **Prefixes are compared, not full hashes.** "The anchor output locked to the owner" means its lock-script hash's first 20 bytes equal `owner_lock_hash_prefix` — the same prefix match the authorizing-input check uses (§3), and the same 160-bit collision margin (§2: a targeted collision is infeasible, and a precomputed pair needs very large effort plus a victim who accepts an attacker-supplied address).
- **The refund is anchored to a position, not scanned transaction-wide (issue #1, fixed).** An earlier revision summed every output whose lock matched the owner prefix, transaction-wide, against this group's own typed-input sum. That let two recipient-path groups sharing the same owner each pass by counting the same owner-locked output — each group's check saw the full output and compared only against its own obligation, so the owner was effectively paid once for two groups' worth of refund. Anchoring to `own_group_first_input_index` closes this: every input belongs to exactly one script group, so the anchor index — and therefore the anchor output — can never be shared between two groups. `docs/security-model.md` §4.6 has the full reasoning; `tests/src/tests.rs`'s `two_recipient_groups_sharing_an_owner_cannot_double_count_a_refund` exercises it directly. CKB does not keep a group's inputs contiguous — inputs can interleave as A, B, A — and the anchor does not assume they are: it is the group's *lowest* input index, so group A's refund sits at index 0 and group B's at index 1, while A's second cell (index 2) only adds to A's refund (`interleaved_groups_each_refund_at_their_own_first_input_index`, and `interleaved_groups_refund_at_a_later_input_index_fails` for a refund placed at A's later input).
- **Multiple typed inputs in one group still sum together,** but the combined total must now appear in that single anchor output rather than being split across several owner-locked outputs — splitting the refund across outputs is no longer supported, since only the anchor position is consulted.
- **The recipient funds the new token cell.** Because the whole capacity returns to the owner, the recipient must bring fresh capacity for the token cell they keep. `buildRecoveryClaim` does this from the recipient's own cells.
- **Integration note: output position is load-bearing for typed claims.** A typed claim's owner-capacity refund must be a single output at the same index as the claimed Tranfr cell's own first input (in the whole transaction, not just the script group). `buildRecoveryClaim` already places it there by construction (the Tranfr input is input 0 and the refund is output 0 for the single-group transactions it builds), and after fee completion and signing it checks that pairing again, throwing a clear error if a signer reordered inputs or outputs or shrank the refund (`sdk/tests/client.test.ts`: `buildRecoveryClaim on a typed cell refuses a signed transaction whose refund anchor moved`), but any wallet, multi-signer flow, or other tool that assembles or re-orders this transaction's inputs or outputs independently must preserve that positional pairing — reordering outputs after the fact, or combining multiple Tranfr claims into one transaction without keeping each claim's own refund at its own input's index, will make the refund fail `ERR_INSUFFICIENT_OWNER_REFUND` even though a refund of the right size exists elsewhere in the transaction.

## 6. Transaction-level behaviour

- **Script groups.** CKB runs a lock script once per group of inputs sharing the same lock script, args included.
- **The authorizing input can be anywhere in the transaction.** Unlike the deadline check (next point), the owner/recipient prefix match scans every input in the transaction (`Source::Input`), not just this script's group — the authorizing wallet cell need not share this lock.
- **Every input in the group is checked against the deadline.** On the recipient path the script loops over every input in the group (`ERR_LOAD_SINCE` if that syscall fails). Checking only the first input would let a recipient pair a mature input with a second unmatured cell sharing the same lock, and claim it early.
- **Owner path ignores `since`.** Any `since` (none, relative, other metric) is accepted on the owner path, including on a cell whose `deadline_since` is malformed.
- **Outputs are almost unconstrained.** The lock checks authorization only, with one exception: on the recipient path, a typed input forces a plain-CKB output with enough capacity, locked to `owner_lock_hash_prefix`, at the group's anchor position (§5.1). It otherwise doesn't constrain where outputs go, whether a renewed cell keeps the same owner, or what happens to a type script on the cell. Those are the transaction builder's responsibility (`docs/security-model.md` §5).
- **Replay.** Unlike v1, this lock does not itself bind a transaction via a signature — that protection now comes entirely from the authorizing input's own lock (whatever CKB requires to spend it). A transaction spending a Tranfr cell is only as replay-resistant as the wallet cell that authorizes it.

## 7. Error codes

| Code | Name | Meaning |
|---|---|---|
| 0 | — | Success. |
| 1 | `ERR_ARGS_LEN` | Args are not exactly 48 bytes. |
| 2 | `ERR_NO_AUTHORIZING_INPUT` | No input in the transaction matches `owner_lock_hash_prefix`, and none matches `recipient_lock_hash_prefix` either. |
| 3 | `ERR_RELATIVE_SINCE` | RECIPIENT path: an input's `since` has the relative flag set. |
| 4 | `ERR_SINCE_NOT_ELIGIBLE` | RECIPIENT path: wrong metric, malformed `deadline_since`, or deadline not yet reached. |
| 5 | `ERR_LOAD_SCRIPT` | Could not load the script. |
| 6 | `ERR_LOAD_SINCE` | Could not load an input's `since`. |
| 7 | `ERR_INSUFFICIENT_OWNER_REFUND` | RECIPIENT path, typed cell: the anchor output isn't locked to `owner_lock_hash_prefix`, or doesn't carry at least the summed capacity of the typed inputs in this group (§5.1). |
| 8 | `ERR_LOAD_CELL` | Could not load a cell's capacity, type hash, or lock hash. |
| 9 | `ERR_OVERFLOW` | A `u128` capacity sum overflowed (§5.1). |
| 10 | `ERR_LOAD_GROUP` | Could not find this script's own group among the transaction's inputs (unreachable: a running script always has at least one input). |
| 11 | `ERR_TYPED_OWNER_REFUND` | RECIPIENT path, typed cell: the anchor output is locked to `owner_lock_hash_prefix` but carries a type script; the refund must be plain CKB (§5.1). |

The recipient path checks for a recipient-locked input, then the `since` gate, then the refund gate, each with its own error, so an unauthorized attempt and an on-time-but-underfunded attempt are always distinguishable.

## 8. Deployment reference (testnet)

| Field | Value |
|---|---|
| Network | CKB Testnet (Pudge), genesis `0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606` |
| `code_hash` | `0x7d7d5a86026e7c65e173db3d8915201d7879612ad4afcb28c7a4ae73288d5080` (Type ID) |
| `hash_type` | `type` |
| Cell dep | `0xdcd67ea1d20bd96340a6d11e6082904320ede1f962f947a525df6ab3528ca4be` index `0`, `dep_type = code` |
| Binary data hash | `0xa914eb9630eaf6b0b5668c3b65a17344152a9ea0de6618c45ced556c9e4110dd` |

This is the input-presence-authorization binary (§1–§3 above) with the positional refund-anchor fix for issue #1 and the plain-refund rule (§5.1), 40,856 bytes, built from commit `862e200` and reproduced byte-for-byte by GitHub CI on a separate runner (`docs/deployment.md`). Prior deployments are kept as superseded in `docs/deployment.md`'s "previous deployments" section.

Because the deployment uses Type ID, cells reference the script by its type hash, not its code. Whoever controls the code cell can replace the binary for every Tranfr cell. This is acceptable for a testnet proof of concept and must not carry over to mainnet as-is (`docs/security-model.md` §2.1).

## 9. Non-goals for v2

- No multi-recipient or threshold recovery: `recipient_lock_hash_prefix` is a single value, not a list or Merkle root.
- No restriction on signer types for owner or recipient (contrast v1 §3.1, non-goal removed): authorization is delegated to whatever lock each role's holder already uses, for better or worse (§1, §3).
- No on-chain distinction between "heartbeat" and "recipient change": both are owner-path spends producing a new cell. The distinction exists only in the SDK (`renewTranfr`).
- The lock mostly ignores the type field, with the single exception of the recipient-path capacity refund for typed cells (§5.1), which must itself be untyped; it does not inspect the token type, amount, or destination. The SDK preserves a cell's type script and data when spending it (splitting the capacity and tokens on a recipient claim), but only creates plain CKB cells (`docs/security-model.md` §5.2).
