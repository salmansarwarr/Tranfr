// Tranfr lock script — args parsing, OWNER/RECIPIENT paths.
//
// Authorization is delegated: a spend is authorized by the *presence* of an
// input in the transaction whose own lock hash starts with the stored owner
// or recipient prefix, not by a signature this script verifies itself. The
// security of each role is therefore exactly the security of whatever lock
// its holder chose for their own wallet cell (docs/security-model.md).
//
// Layout:
//   1. Script args (48 bytes): owner_prefix (20B) + recipient_prefix (20B) + deadline_since (8B, LE u64)
//
// There is no witness layout of Tranfr's own: no mode byte, no signature.
//
// Syscalls used:
//   - ckb_std::high_level::load_script
//   - ckb_std::high_level::load_cell_lock_hash (Source::Input, to find an authorizing input)
//   - ckb_std::high_level::load_input_since (Source::GroupInput, recipient deadline gate)
//   - ckb_std::high_level::load_cell_type_hash / load_cell_capacity (recipient refund gate)

#![cfg_attr(not(any(feature = "library", test)), no_std)]
#![cfg_attr(not(test), no_main)]

#[cfg(any(feature = "library", test))]
extern crate alloc;

// Pull in the since-comparison primitives (step 2, wired in step 4).
extern crate since_cmp;
pub use since_cmp::{epoch_number_with_fraction_cmp, recipient_path_eligible, since_value_satisfied};

use ckb_std::ckb_constants::Source;
use ckb_std::error::SysError;
#[allow(unused_imports)]
use ckb_std::ckb_types::prelude::*;
use ckb_std::high_level::{
    load_cell_capacity, load_cell_lock_hash, load_cell_type_hash, load_input_since, load_script,
    load_script_hash,
};

#[cfg(not(any(feature = "library", test)))]
ckb_std::entry!(program_entry);
#[cfg(not(any(feature = "library", test)))]
// 16 KB fixed heap + 1.2 MB dynamic heap (ckb-std defaults).
ckb_std::default_alloc!(16384, 1258306, 64);

// ── Error codes ──────────────────────────────────────────────────────────────
// These are the values the lock script will return to the CKB VM.
// 0 is success; all non-zero values are failures.

/// `args` length is not exactly 48 bytes.
pub const ERR_ARGS_LEN: i8 = 1;
/// No input in the transaction has a lock hash matching the owner prefix,
/// and none matches the recipient prefix either.
pub const ERR_NO_AUTHORIZING_INPUT: i8 = 2;
/// RECIPIENT path: an input's `since` value was relative-flagged (only
/// absolute is valid on this path).
pub const ERR_RELATIVE_SINCE: i8 = 3;
/// RECIPIENT path: an input's `since` metric was not epoch-with-fraction,
/// or it did not reach the deadline.
pub const ERR_SINCE_NOT_ELIGIBLE: i8 = 4;
/// Failed to load the script args.
pub const ERR_LOAD_SCRIPT: i8 = 5;
/// Failed to load an input's `since` field.
pub const ERR_LOAD_SINCE: i8 = 6;
/// RECIPIENT path: the cell carries a type script (e.g. a UDT), so its
/// capacity must be refunded to the owner, but the output at this group's
/// anchor position isn't locked to the owner prefix or carries less than
/// the summed capacity of the typed inputs in the group.
pub const ERR_INSUFFICIENT_OWNER_REFUND: i8 = 7;
/// Failed to load a cell's capacity, type hash, or lock hash.
pub const ERR_LOAD_CELL: i8 = 8;
/// A `u128` capacity sum overflowed.
pub const ERR_OVERFLOW: i8 = 9;
/// Failed to find this script's own group among the transaction's inputs
/// (should be unreachable: a running script always has at least one input).
pub const ERR_LOAD_GROUP: i8 = 10;
/// RECIPIENT path: the anchor output is locked to the owner but carries a type
/// script. The refund must be plain CKB: a type script chosen by the claimer
/// could make the refunded capacity unspendable for the owner.
pub const ERR_TYPED_OWNER_REFUND: i8 = 11;

// ── Layout constants ──────────────────────────────────────────────────────────

/// Fixed width of Tranfr lock script args: 20 + 20 + 8 = 48 bytes.
pub const ARGS_LEN: usize = 48;

/// Width of a lock-hash prefix (first 20 bytes of a 32-byte blake2b256 script hash).
pub const LOCK_HASH_PREFIX_LEN: usize = 20;

// ── Parsed types ─────────────────────────────────────────────────────────────

/// Parsed 48-byte Tranfr script args.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct TranfrArgs {
    pub owner_prefix: [u8; LOCK_HASH_PREFIX_LEN],
    pub recipient_prefix: [u8; LOCK_HASH_PREFIX_LEN],
    pub deadline_since: u64,
}

// ── Parsing functions ────────────────────────────────────────────────────────

/// Parses and validates Tranfr lock args from raw bytes.
/// Returns ERR_ARGS_LEN if the slice is not exactly 48 bytes.
pub fn parse_tranfr_args(args: &[u8]) -> Result<TranfrArgs, i8> {
    if args.len() != ARGS_LEN {
        return Err(ERR_ARGS_LEN);
    }

    let mut owner_prefix = [0u8; LOCK_HASH_PREFIX_LEN];
    owner_prefix.copy_from_slice(&args[0..20]);

    let mut recipient_prefix = [0u8; LOCK_HASH_PREFIX_LEN];
    recipient_prefix.copy_from_slice(&args[20..40]);

    let deadline_bytes: [u8; 8] = match args[40..48].try_into() {
        Ok(b) => b,
        Err(_) => return Err(ERR_ARGS_LEN),
    };
    let deadline_since = u64::from_le_bytes(deadline_bytes);

    Ok(TranfrArgs {
        owner_prefix,
        recipient_prefix,
        deadline_since,
    })
}

/// Loads the current script via syscall and parses Tranfr args from it.
pub fn load_and_parse_args() -> Result<TranfrArgs, i8> {
    let script = load_script().map_err(|_| ERR_LOAD_SCRIPT)?;
    let args = script.args().raw_data();
    parse_tranfr_args(args.as_ref())
}

// ── Authorizing-input check ──────────────────────────────────────────────────

/// Whether any input *anywhere in the transaction* has a lock hash whose
/// first 20 bytes equal `prefix`. Used for both the owner check (any input,
/// not just this script's group — the owner's wallet cell need not share
/// this lock) and the recipient check.
pub fn any_input_lock_hash_has_prefix(prefix: &[u8; LOCK_HASH_PREFIX_LEN]) -> Result<bool, i8> {
    let mut i = 0usize;
    loop {
        match load_cell_lock_hash(i, Source::Input) {
            Ok(hash) => {
                if &hash[0..LOCK_HASH_PREFIX_LEN] == prefix {
                    return Ok(true);
                }
                i += 1;
            }
            Err(SysError::IndexOutOfBound) => return Ok(false),
            Err(_) => return Err(ERR_LOAD_CELL),
        }
    }
}

// ── Recipient since gate ─────────────────────────────────────────────────────

/// Bit 63 of `since`: set means relative (anchored to the cell's commitment block).
const SINCE_RELATIVE_BIT: u64 = 1 << 63;

/// Pure recipient-path gate (docs/spec.md §5). A relative-flagged input
/// `since` is rejected outright with `ERR_RELATIVE_SINCE`; any other
/// metric mismatch, malformed deadline, or not-yet-reached deadline is
/// `ERR_SINCE_NOT_ELIGIBLE`. No fallback comparison is ever attempted.
pub fn check_recipient_since(input_since: u64, deadline_since: u64) -> Result<(), i8> {
    if input_since & SINCE_RELATIVE_BIT != 0 {
        return Err(ERR_RELATIVE_SINCE);
    }
    if recipient_path_eligible(input_since, deadline_since) {
        Ok(())
    } else {
        Err(ERR_SINCE_NOT_ELIGIBLE)
    }
}

/// Applies the gate to EVERY input in this script group, not just the
/// first. The script runs once per group of inputs sharing this lock, and
/// consensus enforces each input's own `since` independently — so checking
/// only input 0 would let a recipient pair a mature input with a second,
/// unmatured cell (identical lock => identical deadline) and claim it early.
fn verify_recipient_since(args: &TranfrArgs) -> Result<(), i8> {
    let mut i = 0usize;
    loop {
        match load_input_since(i, Source::GroupInput) {
            Ok(input_since) => check_recipient_since(input_since, args.deadline_since)?,
            Err(SysError::IndexOutOfBound) => return Ok(()),
            Err(_) => return Err(ERR_LOAD_SINCE),
        }
        i += 1;
    }
}

// ── Recipient refund gate (typed cells) ─────────────────────────────────────

/// The transaction-wide (`Source::Input`) index of this script group's own
/// first input: the lowest index whose lock hash equals this script's own
/// hash. A group's inputs need not be contiguous (CKB allows A, B, A), but
/// each input belongs to exactly one group, so this lowest index is unique
/// to this group — no other script group in the transaction can share it.
fn own_group_first_input_index() -> Result<usize, i8> {
    let own_lock_hash = load_script_hash().map_err(|_| ERR_LOAD_SCRIPT)?;
    let mut i = 0usize;
    loop {
        match load_cell_lock_hash(i, Source::Input) {
            Ok(lock_hash) => {
                if lock_hash == own_lock_hash {
                    return Ok(i);
                }
                i += 1;
            }
            // Unreachable: a running script group always has at least one
            // input, so its own lock hash must turn up before this.
            Err(SysError::IndexOutOfBound) => return Err(ERR_LOAD_GROUP),
            Err(_) => return Err(ERR_LOAD_CELL),
        }
    }
}

/// RECIPIENT path refund rule (docs/spec.md §5). A plain CKB cell (no type
/// script) is claimed in full, as before. But a *typed* cell — a UDT, say —
/// holds CKB only so the token cell can exist; on the recipient's claim the
/// recipient keeps the tokens while that backing capacity returns to the
/// owner.
///
/// Concretely, in the recipient path only: sum the capacity of every input in
/// this script group that carries a type script (`u128` via `checked_add`,
/// so overflow is detected rather than silently wrapping). If no group input
/// is typed, the rule is vacuous and the recipient takes everything.
/// Otherwise, the *single* output at this group's own first-input index
/// (`own_group_first_input_index`) must be locked to the owner prefix with
/// capacity at least that sum.
///
/// That output is anchored by position, not found by scanning every output
/// for an owner-prefix match summed transaction-wide: a transaction-wide scan
/// lets two recipient-path script groups that share an owner each pass by
/// pointing at the very same refund output, since neither group's check sees
/// the other group's obligation (issue #1). Anchoring to this group's own
/// input index gives each group a refund output no other group can also
/// claim, since every input index belongs to exactly one group.
///
/// The lock still constrains authorization only: it does not check the token
/// output itself (amount, type, or destination). Preserving the tokens into a
/// recipient-locked output is the transaction builder's job (the SDK's
/// `buildRecoveryClaim`); the lock enforces just the owner's capacity refund.
fn verify_recipient_refund(args: &TranfrArgs) -> Result<(), i8> {
    let mut typed_input_capacity: u128 = 0;
    let mut i = 0usize;
    loop {
        match load_cell_type_hash(i, Source::GroupInput) {
            Ok(type_hash) => {
                if type_hash.is_some() {
                    let cap =
                        load_cell_capacity(i, Source::GroupInput).map_err(|_| ERR_LOAD_CELL)?;
                    typed_input_capacity = typed_input_capacity
                        .checked_add(cap as u128)
                        .ok_or(ERR_OVERFLOW)?;
                }
                i += 1;
            }
            Err(SysError::IndexOutOfBound) => break,
            Err(_) => return Err(ERR_LOAD_CELL),
        }
    }

    // Plain claim (no typed input in the group): unchanged — recipient takes all.
    if typed_input_capacity == 0 {
        return Ok(());
    }

    let refund_index = own_group_first_input_index()?;
    let owner_refund = match load_cell_lock_hash(refund_index, Source::Output) {
        Ok(lock_hash) if &lock_hash[0..LOCK_HASH_PREFIX_LEN] == &args.owner_prefix => {
            // The refund must be plain CKB the owner can freely spend.
            match load_cell_type_hash(refund_index, Source::Output) {
                Ok(None) => {}
                Ok(Some(_)) => return Err(ERR_TYPED_OWNER_REFUND),
                Err(_) => return Err(ERR_LOAD_CELL),
            }
            load_cell_capacity(refund_index, Source::Output).map_err(|_| ERR_LOAD_CELL)? as u128
        }
        Ok(_) => 0,
        Err(SysError::IndexOutOfBound) => 0,
        Err(_) => return Err(ERR_LOAD_CELL),
    };

    if owner_refund >= typed_input_capacity {
        Ok(())
    } else {
        Err(ERR_INSUFFICIENT_OWNER_REFUND)
    }
}

// ── Entry point ───────────────────────────────────────────────────────────────

fn run() -> Result<(), i8> {
    let args = load_and_parse_args()?;

    // OWNER path: unconditional. Any input anywhere in the transaction whose
    // lock hash starts with owner_prefix authorizes the spend outright, no
    // since check, ever.
    if any_input_lock_hash_has_prefix(&args.owner_prefix)? {
        return Ok(());
    }

    // RECIPIENT path: an input anywhere in the transaction must have a lock
    // hash starting with recipient_prefix, AND every input in this script
    // group must have reached the deadline, AND (for typed cells) the
    // owner's capacity refund must be satisfied.
    if any_input_lock_hash_has_prefix(&args.recipient_prefix)? {
        verify_recipient_since(&args)?;
        verify_recipient_refund(&args)?;
        return Ok(());
    }

    Err(ERR_NO_AUTHORIZING_INPUT)
}

pub fn program_entry() -> i8 {
    match run() {
        Ok(()) => 0,
        Err(err) => err,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_tranfr_args_valid() {
        let mut args = [0u8; 48];
        args[0..20].fill(0xAA);
        args[20..40].fill(0xBB);
        let deadline = 0x2000000000000050u64; // epoch-with-fraction absolute since
        args[40..48].copy_from_slice(&deadline.to_le_bytes());

        let parsed = parse_tranfr_args(&args).expect("valid args");
        assert_eq!(parsed.owner_prefix, [0xAA; 20]);
        assert_eq!(parsed.recipient_prefix, [0xBB; 20]);
        assert_eq!(parsed.deadline_since, deadline);
    }

    fn decode_hex_exact<const N: usize>(hex_str: &str) -> [u8; N] {
        let s = hex_str.strip_prefix("0x").unwrap_or(hex_str);
        assert_eq!(s.len(), N * 2, "hex length mismatch");
        let mut out = [0u8; N];
        for i in 0..N {
            out[i] = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).expect("valid hex byte");
        }
        out
    }

    #[test]
    fn test_cross_language_golden_vectors_args() {
        // Vector 1: Uniform AA/BB
        let hex1 = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb5000000000000020";
        let bytes1 = decode_hex_exact::<48>(hex1);
        let parsed1 = parse_tranfr_args(&bytes1).expect("vector 1 valid");
        assert_eq!(parsed1.owner_prefix, [0xaa; 20]);
        assert_eq!(parsed1.recipient_prefix, [0xbb; 20]);
        assert_eq!(parsed1.deadline_since, 0x2000000000000050);

        // Vector 2: Zeros
        let hex2 = "0x000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000010020";
        let bytes2 = decode_hex_exact::<48>(hex2);
        let parsed2 = parse_tranfr_args(&bytes2).expect("vector 2 valid");
        assert_eq!(parsed2.owner_prefix, [0x00; 20]);
        assert_eq!(parsed2.recipient_prefix, [0x00; 20]);
        assert_eq!(parsed2.deadline_since, 0x2000010000000000);

        // Vector 3: Testnet-style lock-hash prefixes + 540-epoch deadline
        let hex3 = "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d466606ff9d91930d0eece350366b822c40d602f11c02000000080720";
        let bytes3 = decode_hex_exact::<48>(hex3);
        let parsed3 = parse_tranfr_args(&bytes3).expect("vector 3 valid");
        assert_eq!(parsed3.owner_prefix, decode_hex_exact::<20>("9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d"));
        assert_eq!(parsed3.recipient_prefix, decode_hex_exact::<20>("466606ff9d91930d0eece350366b822c40d602f1"));
        assert_eq!(parsed3.deadline_since, 0x200708000000021c);
    }

    #[test]
    fn test_parse_tranfr_args_invalid_len() {
        assert_eq!(parse_tranfr_args(&[]).unwrap_err(), ERR_ARGS_LEN);
        assert_eq!(parse_tranfr_args(&[0u8; 47]).unwrap_err(), ERR_ARGS_LEN);
        assert_eq!(parse_tranfr_args(&[0u8; 49]).unwrap_err(), ERR_ARGS_LEN);
    }

    fn since(flags: u8, epoch: u64, index: u64, length: u64) -> u64 {
        ((flags as u64) << 56) | (length << 40) | (index << 24) | epoch
    }

    #[test]
    fn recipient_since_gate() {
        let deadline = since(0x20, 100, 1, 4);
        // at boundary and after: ok
        assert_eq!(check_recipient_since(since(0x20, 100, 1, 4), deadline), Ok(()));
        assert_eq!(check_recipient_since(since(0x20, 100, 2, 8), deadline), Ok(()));
        assert_eq!(check_recipient_since(since(0x20, 101, 0, 1), deadline), Ok(()));
        // before: not eligible
        assert_eq!(check_recipient_since(since(0x20, 100, 0, 4), deadline), Err(ERR_SINCE_NOT_ELIGIBLE));
        assert_eq!(check_recipient_since(since(0x20, 99, 3, 4), deadline), Err(ERR_SINCE_NOT_ELIGIBLE));
        // degenerate zero-length early-claim attempt
        assert_eq!(check_recipient_since(since(0x20, 100, 0, 0), deadline), Err(ERR_SINCE_NOT_ELIGIBLE));
        // no since at all
        assert_eq!(check_recipient_since(0, deadline), Err(ERR_SINCE_NOT_ELIGIBLE));
        // relative-flagged epoch since, even far in the future
        assert_eq!(check_recipient_since(since(0xA0, 999, 0, 1), deadline), Err(ERR_RELATIVE_SINCE));
        // other metrics (block number / timestamp), absolute
        assert_eq!(check_recipient_since(since(0x00, 999_999, 0, 0), deadline), Err(ERR_SINCE_NOT_ELIGIBLE));
        assert_eq!(check_recipient_since(since(0x40, 999_999, 0, 0), deadline), Err(ERR_SINCE_NOT_ELIGIBLE));
        // malformed deadline (non-epoch metric) never satisfiable
        assert_eq!(check_recipient_since(since(0x20, 999, 0, 1), since(0x00, 1, 0, 0)), Err(ERR_SINCE_NOT_ELIGIBLE));
    }
}
