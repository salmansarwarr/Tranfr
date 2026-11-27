// Integration tests for tranfr-lock's input-presence authorization model
// (docs/spec.md): a spend is authorized by the *presence* of an input
// elsewhere in the transaction whose own lock hash starts with the stored
// owner/recipient prefix — there is no witness or signature of Tranfr's own
// to build or tamper with here.

use ckb_testtool::ckb_error::Error;
use ckb_testtool::ckb_types::{bytes::Bytes, core::TransactionBuilder, packed::*, prelude::*};
use ckb_testtool::context::Context;
use ckb_testtool::builtin::ALWAYS_SUCCESS;

const ERR_ARGS_LEN: i8 = 1;
const ERR_NO_AUTHORIZING_INPUT: i8 = 2;
const ERR_RELATIVE_SINCE: i8 = 3;
const ERR_SINCE_NOT_ELIGIBLE: i8 = 4;
const ERR_INSUFFICIENT_OWNER_REFUND: i8 = 7;
const ERR_TYPED_OWNER_REFUND: i8 = 11;

fn assert_error_code(err: &Error, expected_code: i8) {
    let err_str = err.to_string();
    let expected_pattern = format!("error code {expected_code}");
    assert!(
        err_str.contains(&expected_pattern),
        "Expected error code {expected_code}, got: {err_str}"
    );
}

/// Packs an RFC 0017 `since`: flags byte, then (epoch, index, length).
fn since(flags: u8, epoch: u64, index: u64, length: u64) -> u64 {
    ((flags as u64) << 56) | (length << 40) | (index << 24) | epoch
}

const ABS_EPOCH: u8 = 0x20;
const REL_EPOCH: u8 = 0xA0;

/// Builds a standalone `always-success` lock script with the given args, to
/// stand in for an owner/recipient's own wallet lock (any lock the role
/// already uses — this is the whole point of delegated authorization, it
/// need not be secp256k1).
fn wallet_lock(context: &mut Context, args: &[u8]) -> Script {
    let out_point = context.deploy_cell(ALWAYS_SUCCESS.clone());
    context
        .build_script(&out_point, Bytes::copy_from_slice(args))
        .expect("wallet script")
}

/// First 20 bytes of a script's blake2b256 hash.
fn prefix_of(script: &Script) -> [u8; 20] {
    let mut out = [0u8; 20];
    out.copy_from_slice(&script.calc_script_hash().as_bytes()[0..20]);
    out
}

fn args_for(owner_prefix: &[u8; 20], recipient_prefix: &[u8; 20], deadline: u64) -> Bytes {
    let mut args = Vec::with_capacity(48);
    args.extend_from_slice(owner_prefix);
    args.extend_from_slice(recipient_prefix);
    args.extend_from_slice(&deadline.to_le_bytes());
    Bytes::from(args)
}

/// A Tranfr-locked input to the transaction's single script group.
struct TranfrInput {
    since: u64,
    typed: bool,
    capacity: u64,
}

/// An output of the transaction, locked to an arbitrary script.
struct TxOutput {
    lock: Script,
    typed: bool,
    capacity: u64,
    data: Bytes,
}

fn plain_output(lock: Script, capacity: u64) -> TxOutput {
    TxOutput { lock, typed: false, capacity, data: Bytes::new() }
}

fn token(n: u8) -> Bytes {
    Bytes::from(vec![n; 16]) // 16-byte little-endian UDT amount, value irrelevant to the lock
}

/// Builds a transaction spending `tranfr_inputs` (one script group, all under
/// `args`) plus `extra_inputs` — additional cells, elsewhere in the
/// transaction, each locked by one of the given scripts. No Tranfr witness
/// exists to sign: authorization is the presence of `extra_inputs` whose lock
/// hash matches the args' owner/recipient prefix, nothing more.
fn build_tx(
    context: &mut Context,
    args: Bytes,
    tranfr_inputs: &[TranfrInput],
    extra_inputs: &[Script],
    outputs: &[TxOutput],
) -> ckb_testtool::ckb_types::core::TransactionView {
    let out_point = context.deploy_cell_by_name("tranfr-lock");
    let lock_script = context.build_script(&out_point, args).expect("script");
    let always = context.deploy_cell(ALWAYS_SUCCESS.clone());
    let type_script = context
        .build_script(&always, Bytes::from_static(b"udt"))
        .expect("type script");

    let mut builder = TransactionBuilder::default();
    for inp in tranfr_inputs {
        let mut co = CellOutput::new_builder().capacity(inp.capacity).lock(lock_script.clone());
        if inp.typed {
            co = co.type_(Some(type_script.clone()).pack());
        }
        let out_point = context.create_cell(co.build(), Bytes::new());
        builder = builder.input(
            CellInput::new_builder()
                .previous_output(out_point)
                .since(Pack::<Uint64>::pack(&inp.since))
                .build(),
        );
    }
    for extra in extra_inputs {
        let out_point = context.create_cell(
            CellOutput::new_builder().capacity(1000u64).lock(extra.clone()).build(),
            Bytes::new(),
        );
        builder = builder.input(CellInput::new_builder().previous_output(out_point).build());
    }
    for out in outputs {
        let mut co = CellOutput::new_builder().capacity(out.capacity).lock(out.lock.clone());
        if out.typed {
            co = co.type_(Some(type_script.clone()).pack());
        }
        builder = builder.output(co.build()).output_data(out.data.pack());
    }
    context.complete_tx(builder.build())
}

fn verify(context: &Context, tx: &ckb_testtool::ckb_types::core::TransactionView) -> Result<u64, Error> {
    context.verify_tx(tx, 100_000_000)
}

// ── Args length ───────────────────────────────────────────────────────────────

#[test]
fn test_reject_invalid_args_length() {
    for bad_len in [0usize, 1, 47, 49, 72] {
        let mut context = Context::default();
        let out_point = context.deploy_cell_by_name("tranfr-lock");
        let lock_script = context
            .build_script(&out_point, Bytes::from(vec![0u8; bad_len]))
            .expect("script");
        let input_out_point = context.create_cell(
            CellOutput::new_builder().capacity(1000u64).lock(lock_script.clone()).build(),
            Bytes::new(),
        );
        let tx = TransactionBuilder::default()
            .input(CellInput::new_builder().previous_output(input_out_point).build())
            .output(CellOutput::new_builder().capacity(1000u64).lock(lock_script).build())
            .output_data(Bytes::new().pack())
            .build();
        let tx = context.complete_tx(tx);
        assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_ARGS_LEN);
    }
}

// ── Owner path ────────────────────────────────────────────────────────────────

#[test]
fn test_owner_succeeds_with_owner_locked_input_before_and_after_deadline() {
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));

    for input_since in [0u64, since(ABS_EPOCH, 999, 0, 1)] {
        let args = args_for(&owner_prefix, &recipient_prefix, since(ABS_EPOCH, 100, 1, 4));
        let tx = build_tx(
            &mut context,
            args,
            &[TranfrInput { since: input_since, typed: false, capacity: 1000 }],
            &[owner.clone()],
            &[plain_output(owner.clone(), 1000)],
        );
        verify(&context, &tx).expect("owner-authorized spend should pass");
    }
}

#[test]
fn test_same_identity_as_owner_and_recipient_takes_the_owner_path() {
    // One wallet named as both owner and recipient. The owner check runs
    // first and returns as soon as that wallet's input is present, so the
    // recipient gates are never reached: a typed cell is spent before the
    // deadline, with no `since` and no owner refund, which the recipient path
    // alone would reject twice over.
    let mut context = Context::default();
    let shared = wallet_lock(&mut context, b"shared");
    let shared_prefix = prefix_of(&shared);
    let args = args_for(&shared_prefix, &shared_prefix, since(ABS_EPOCH, 100, 1, 4));
    let tx = build_tx(
        &mut context,
        args,
        &[TranfrInput { since: 0, typed: true, capacity: 1000 }],
        &[shared.clone()],
        &[TxOutput { lock: shared, typed: true, capacity: 1000, data: token(1) }],
    );
    verify(&context, &tx).expect("a shared owner/recipient identity has unconditional owner authority");
}

#[test]
fn test_owner_fails_without_owner_locked_input() {
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let stranger = wallet_lock(&mut context, b"stranger");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let args = args_for(&owner_prefix, &recipient_prefix, since(ABS_EPOCH, 100, 1, 4));

    let tx = build_tx(
        &mut context,
        args,
        &[TranfrInput { since: 0, typed: false, capacity: 1000 }],
        &[stranger.clone()],
        &[plain_output(stranger, 1000)],
    );
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_NO_AUTHORIZING_INPUT);
}

// ── Recipient path ───────────────────────────────────────────────────────────

#[test]
fn test_recipient_fails_before_deadline_and_at_deadline_minus_one() {
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);

    for early_since in [
        0,                            // no since at all
        since(ABS_EPOCH, 100, 0, 4),  // deadline minus one tick, same epoch
        since(ABS_EPOCH, 99, 3, 4),   // earlier epoch
    ] {
        let tx = build_tx(
            &mut context,
            args.clone(),
            &[TranfrInput { since: early_since, typed: false, capacity: 1000 }],
            &[recipient.clone()],
            &[plain_output(recipient.clone(), 1000)],
        );
        assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_SINCE_NOT_ELIGIBLE);
    }
}

#[test]
fn test_recipient_fails_with_mixed_maturity_group() {
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);
    let mature = since(ABS_EPOCH, 101, 0, 1);
    let early = since(ABS_EPOCH, 99, 0, 1);

    // A mature input must not shield an unmatured one sharing the same group,
    // in either order.
    for sinces in [[mature, early], [early, mature]] {
        let tx = build_tx(
            &mut context,
            args.clone(),
            &[
                TranfrInput { since: sinces[0], typed: false, capacity: 1000 },
                TranfrInput { since: sinces[1], typed: false, capacity: 1000 },
            ],
            &[recipient.clone()],
            &[plain_output(recipient.clone(), 2000)],
        );
        assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_SINCE_NOT_ELIGIBLE);
    }

    // A relative since on one input is rejected too, even if the other is mature.
    let tx = build_tx(
        &mut context,
        args,
        &[
            TranfrInput { since: mature, typed: false, capacity: 1000 },
            TranfrInput { since: since(REL_EPOCH, 999, 0, 1), typed: false, capacity: 1000 },
        ],
        &[recipient.clone()],
        &[plain_output(recipient, 2000)],
    );
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_RELATIVE_SINCE);
}

#[test]
fn test_recipient_passes_at_deadline_with_recipient_locked_input() {
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);

    for input_since in [
        deadline,                    // exact boundary
        since(ABS_EPOCH, 100, 2, 8), // equal ratio, different denominator
        since(ABS_EPOCH, 101, 0, 1), // later epoch
    ] {
        let tx = build_tx(
            &mut context,
            args.clone(),
            &[TranfrInput { since: input_since, typed: false, capacity: 1000 }],
            &[recipient.clone()],
            &[plain_output(recipient.clone(), 1000)],
        );
        verify(&context, &tx).unwrap_or_else(|e| panic!("since {input_since:#x} should pass: {e}"));
    }
}

#[test]
fn test_recipient_fails_with_no_recipient_locked_input() {
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let stranger = wallet_lock(&mut context, b"stranger");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);

    let tx = build_tx(
        &mut context,
        args,
        &[TranfrInput { since: since(ABS_EPOCH, 500, 0, 1), typed: false, capacity: 1000 }],
        &[stranger.clone()],
        &[plain_output(stranger, 1000)],
    );
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_NO_AUTHORIZING_INPUT);
}

// ── Cross-role independence ───────────────────────────────────────────────────

#[test]
fn test_recipient_locked_input_alone_does_not_grant_owner_path() {
    // A recipient-locked input, but the since gate is deliberately left
    // unmet: this must fail the deadline check (recipient path), never
    // silently succeed via the owner path.
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);

    let tx = build_tx(
        &mut context,
        args,
        &[TranfrInput { since: 0, typed: false, capacity: 1000 }],
        &[recipient.clone()],
        &[plain_output(recipient, 1000)],
    );
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_SINCE_NOT_ELIGIBLE);
}

#[test]
fn test_owner_locked_input_alone_does_not_require_recipient_gates() {
    // The owner path is unconditional: an owner-locked input succeeds
    // regardless of since, even with no recipient-locked input anywhere.
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);

    let tx = build_tx(
        &mut context,
        args,
        &[TranfrInput { since: 0, typed: false, capacity: 1000 }],
        &[owner.clone()],
        &[plain_output(owner, 1000)],
    );
    verify(&context, &tx).expect("owner path is unconditional");
}

// ── Prefix matching ───────────────────────────────────────────────────────────

#[test]
fn test_prefix_differing_in_last_byte_fails() {
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let mut owner_prefix = prefix_of(&owner);
    let recipient_prefix = prefix_of(&recipient);
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    owner_prefix[19] ^= 0x01; // flip the last byte of the stored prefix
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);

    let tx = build_tx(
        &mut context,
        args,
        &[TranfrInput { since: 0, typed: false, capacity: 1000 }],
        &[owner.clone()],
        &[plain_output(owner, 1000)],
    );
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_NO_AUTHORIZING_INPUT);
}

#[test]
fn test_match_on_only_first_19_bytes_fails() {
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);

    // A candidate wallet lock whose hash matches the owner prefix in its
    // first 19 bytes but not its 20th must not authorize the spend.
    let mut near_miss_args = owner.args().raw_data().to_vec();
    near_miss_args.push(0xffu8);
    let near_miss = wallet_lock(&mut context, &near_miss_args);
    // Only proceed if this candidate's prefix genuinely differs (guards
    // against a hash collision in the first 20 bytes, astronomically
    // unlikely but checked rather than assumed).
    assert_ne!(prefix_of(&near_miss), owner_prefix, "test fixture must actually differ in the prefix");

    let tx = build_tx(
        &mut context,
        args,
        &[TranfrInput { since: 0, typed: false, capacity: 1000 }],
        &[near_miss.clone()],
        &[plain_output(near_miss, 1000)],
    );
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_NO_AUTHORIZING_INPUT);
}

// ── Typed-cell recipient refund rule (docs/spec.md §5) ───────────────────────

#[test]
fn recipient_typed_claim_with_no_refund_fails() {
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let mature = since(ABS_EPOCH, 200, 0, 1);
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);

    let tx = build_tx(
        &mut context,
        args,
        &[TranfrInput { since: mature, typed: true, capacity: 300 }],
        &[recipient.clone()],
        &[TxOutput { lock: recipient, typed: true, capacity: 300, data: token(1) }],
    );
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_INSUFFICIENT_OWNER_REFUND);
}

#[test]
fn recipient_typed_claim_with_underpaid_refund_fails() {
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let mature = since(ABS_EPOCH, 200, 0, 1);
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);

    // Refunds only 299 of the 300 typed capacity to the owner.
    let tx = build_tx(
        &mut context,
        args,
        &[TranfrInput { since: mature, typed: true, capacity: 300 }],
        &[recipient.clone()],
        &[
            plain_output(owner, 299),
            TxOutput { lock: recipient, typed: true, capacity: 142, data: token(1) },
        ],
    );
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_INSUFFICIENT_OWNER_REFUND);
}

#[test]
fn recipient_typed_claim_with_exact_refund_passes() {
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let mature = since(ABS_EPOCH, 200, 0, 1);
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);

    // The full 300 of typed capacity returns to the owner as plain CKB; the
    // recipient takes the tokens in a separately-funded token cell.
    let tx = build_tx(
        &mut context,
        args,
        &[TranfrInput { since: mature, typed: true, capacity: 300 }],
        &[recipient.clone()],
        &[
            plain_output(owner, 300),
            TxOutput { lock: recipient, typed: true, capacity: 142, data: token(1) },
        ],
    );
    verify(&context, &tx).expect("exact owner refund should pass");
}

#[test]
fn recipient_typed_claim_with_typed_owner_refund_fails() {
    // The anchor output is locked to the owner and carries enough capacity,
    // but it has a type script. The claimer chose that script, so it could
    // make the "refunded" CKB unspendable for the owner; the refund has to be
    // plain CKB.
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let mature = since(ABS_EPOCH, 200, 0, 1);
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);

    let tx = build_tx(
        &mut context,
        args,
        &[TranfrInput { since: mature, typed: true, capacity: 300 }],
        &[recipient.clone()],
        &[
            TxOutput { lock: owner, typed: true, capacity: 300, data: Bytes::new() },
            TxOutput { lock: recipient, typed: true, capacity: 142, data: token(1) },
        ],
    );
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_TYPED_OWNER_REFUND);
}

#[test]
fn recipient_typed_owner_refund_at_anchor_is_not_excused_by_a_plain_one_elsewhere() {
    // Only the anchor counts (issue #1): a plain owner refund at another index
    // doesn't make up for a typed one at the anchor.
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let mature = since(ABS_EPOCH, 200, 0, 1);
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);

    let tx = build_tx(
        &mut context,
        args,
        &[TranfrInput { since: mature, typed: true, capacity: 300 }],
        &[recipient.clone()],
        &[
            TxOutput { lock: owner.clone(), typed: true, capacity: 300, data: Bytes::new() },
            plain_output(owner, 300),
            TxOutput { lock: recipient, typed: true, capacity: 142, data: token(1) },
        ],
    );
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_TYPED_OWNER_REFUND);
}

#[test]
fn recipient_mixed_inputs_refund_only_the_typed_part() {
    // One typed input (300) and one plain input (500) in the group. Only the
    // typed 300 must go to the owner; the plain 500 is the recipient's.
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let mature = since(ABS_EPOCH, 200, 0, 1);
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);

    // Refunding exactly the typed part (300) passes, even though the
    // recipient keeps the plain 500.
    let tx = build_tx(
        &mut context,
        args.clone(),
        &[
            TranfrInput { since: mature, typed: true, capacity: 300 },
            TranfrInput { since: mature, typed: false, capacity: 500 },
        ],
        &[recipient.clone()],
        &[
            plain_output(owner.clone(), 300),
            TxOutput { lock: recipient.clone(), typed: true, capacity: 142, data: token(1) },
            plain_output(recipient.clone(), 500),
        ],
    );
    verify(&context, &tx).expect("refunding just the typed part should pass");

    // Refunding less than the typed part (299) still fails, even though the
    // owner output is far smaller than total input capacity.
    let tx = build_tx(
        &mut context,
        args,
        &[
            TranfrInput { since: mature, typed: true, capacity: 300 },
            TranfrInput { since: mature, typed: false, capacity: 500 },
        ],
        &[recipient.clone()],
        &[plain_output(owner, 299), plain_output(recipient, 501)],
    );
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_INSUFFICIENT_OWNER_REFUND);
}

#[test]
fn recipient_multiple_typed_inputs_sum_into_one_positional_output() {
    // Two typed inputs (300 + 400 = 700) in the same group must be refunded
    // in total by the single output positioned at this group's own first
    // input index (here, output 0 — `build_tx` always places Tranfr inputs
    // first). The refund can no longer be split across several owner-locked
    // outputs scattered through the transaction (see
    // `two_recipient_groups_sharing_an_owner_cannot_double_count_a_refund`
    // for why: a scan would let a second group reuse the same outputs).
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let mature = since(ABS_EPOCH, 200, 0, 1);
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);

    let tx = build_tx(
        &mut context,
        args.clone(),
        &[
            TranfrInput { since: mature, typed: true, capacity: 300 },
            TranfrInput { since: mature, typed: true, capacity: 400 },
        ],
        &[recipient.clone()],
        &[
            plain_output(owner.clone(), 700),
            TxOutput { lock: recipient.clone(), typed: true, capacity: 142, data: token(1) },
            TxOutput { lock: recipient.clone(), typed: true, capacity: 142, data: token(2) },
        ],
    );
    verify(&context, &tx).expect("summed refund in the single positional output should pass");

    // Splitting the same total across two owner outputs no longer works: the
    // group's refund is anchored to output 0 alone, so an owner-locked
    // output at index 1 isn't even looked at.
    let tx = build_tx(
        &mut context,
        args.clone(),
        &[
            TranfrInput { since: mature, typed: true, capacity: 300 },
            TranfrInput { since: mature, typed: true, capacity: 400 },
        ],
        &[recipient.clone()],
        &[
            plain_output(owner.clone(), 250),
            plain_output(owner.clone(), 450),
            TxOutput { lock: recipient.clone(), typed: true, capacity: 142, data: token(1) },
            TxOutput { lock: recipient.clone(), typed: true, capacity: 142, data: token(2) },
        ],
    );
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_INSUFFICIENT_OWNER_REFUND);

    // One short of the summed 700 at the anchor output still fails.
    let tx = build_tx(
        &mut context,
        args,
        &[
            TranfrInput { since: mature, typed: true, capacity: 300 },
            TranfrInput { since: mature, typed: true, capacity: 400 },
        ],
        &[recipient.clone()],
        &[plain_output(owner, 699), plain_output(recipient, 1)],
    );
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_INSUFFICIENT_OWNER_REFUND);
}

// ── Cross-lock-group invariant (issue #1) ────────────────────────────────────

#[test]
fn two_recipient_groups_sharing_an_owner_cannot_double_count_a_refund() {
    // Two separate Tranfr cells (different args => different lock scripts =>
    // two distinct script groups), sharing the same owner but with different
    // recipient prefixes, each carrying a typed input. Before the positional
    // fix, each group's refund check scanned every output transaction-wide
    // for an owner-prefix match, so both groups could pass by pointing at
    // the very same refund output — paying the owner once but releasing both
    // cells' tokens. The positional fix anchors group A's refund to the
    // output at *its own* first input's global index, and group B's to
    // *its* own (a different index), so one output can never satisfy two
    // groups at once.
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient_a = wallet_lock(&mut context, b"recipient-a");
    let recipient_b = wallet_lock(&mut context, b"recipient-b");
    let owner_prefix = prefix_of(&owner);
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let mature = since(ABS_EPOCH, 200, 0, 1);

    let args_a = args_for(&owner_prefix, &prefix_of(&recipient_a), deadline);
    let args_b = args_for(&owner_prefix, &prefix_of(&recipient_b), deadline);

    let lock_out_point_a = context.deploy_cell_by_name("tranfr-lock");
    let lock_a = context.build_script(&lock_out_point_a, args_a).expect("script a");
    let lock_out_point_b = context.deploy_cell_by_name("tranfr-lock");
    let lock_b = context.build_script(&lock_out_point_b, args_b).expect("script b");
    let always = context.deploy_cell(ALWAYS_SUCCESS.clone());
    let type_script = context
        .build_script(&always, Bytes::from_static(b"udt"))
        .expect("type script");

    let typed_cell = |ctx: &mut Context, lock: &Script, capacity: u64| {
        let co = CellOutput::new_builder()
            .capacity(capacity)
            .lock(lock.clone())
            .type_(Some(type_script.clone()).pack())
            .build();
        ctx.create_cell(co, Bytes::new())
    };

    // Global input order: [cell A (group A's own index), cell B (group B's
    // own index), recipient-authorizing inputs for both groups].
    let input_a = typed_cell(&mut context, &lock_a, 300);
    let input_b = typed_cell(&mut context, &lock_b, 400);
    let extra_a = context.create_cell(
        CellOutput::new_builder().capacity(1000u64).lock(recipient_a.clone()).build(),
        Bytes::new(),
    );
    let extra_b = context.create_cell(
        CellOutput::new_builder().capacity(1000u64).lock(recipient_b.clone()).build(),
        Bytes::new(),
    );

    let since_input = |out_point: ckb_testtool::ckb_types::packed::OutPoint, s: u64| {
        CellInput::new_builder().previous_output(out_point).since(Pack::<Uint64>::pack(&s)).build()
    };

    // Attack attempt: a single owner-refund output (400, enough for group B
    // alone) at output index 0 — group A's own anchor index. Group A's check
    // (own index 0) sees 400 >= 300, passes. Group B's check (own index 1)
    // looks at output 1, which has no owner refund at all, and must fail.
    let builder = TransactionBuilder::default()
        .input(since_input(input_a.clone(), mature))
        .input(since_input(input_b.clone(), mature))
        .input(CellInput::new_builder().previous_output(extra_a.clone()).build())
        .input(CellInput::new_builder().previous_output(extra_b.clone()).build())
        .output(CellOutput::new_builder().capacity(400u64).lock(owner.clone()).build())
        .output_data(Bytes::new().pack())
        .output(
            CellOutput::new_builder()
                .capacity(142u64)
                .lock(recipient_a.clone())
                .type_(Some(type_script.clone()).pack())
                .build(),
        )
        .output_data(token(1).pack())
        .output(
            CellOutput::new_builder()
                .capacity(142u64)
                .lock(recipient_b.clone())
                .type_(Some(type_script.clone()).pack())
                .build(),
        )
        .output_data(token(2).pack());
    let tx = context.complete_tx(builder.build());
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_INSUFFICIENT_OWNER_REFUND);

    // Fixed: each group's own anchor output refunds it in full (300 at
    // output 0 for group A, 400 at output 1 for group B) — both pass.
    let builder = TransactionBuilder::default()
        .input(since_input(input_a, mature))
        .input(since_input(input_b, mature))
        .input(CellInput::new_builder().previous_output(extra_a).build())
        .input(CellInput::new_builder().previous_output(extra_b).build())
        .output(CellOutput::new_builder().capacity(300u64).lock(owner.clone()).build())
        .output_data(Bytes::new().pack())
        .output(CellOutput::new_builder().capacity(400u64).lock(owner).build())
        .output_data(Bytes::new().pack())
        .output(
            CellOutput::new_builder()
                .capacity(142u64)
                .lock(recipient_a)
                .type_(Some(type_script.clone()).pack())
                .build(),
        )
        .output_data(token(1).pack())
        .output(
            CellOutput::new_builder()
                .capacity(142u64)
                .lock(recipient_b)
                .type_(Some(type_script).pack())
                .build(),
        )
        .output_data(token(2).pack());
    let tx = context.complete_tx(builder.build());
    verify(&context, &tx).expect("each group refunded at its own anchor output should pass");
}

/// Inputs interleaved across two groups, A, B, A, both claiming typed cells
/// on the recipient path. CKB does not keep a group's inputs contiguous, so
/// group A's first input is index 0 and group B's is index 1; group A's
/// second cell (index 2) adds to A's refund, which still sits at index 0.
fn interleaved_groups_tx(refund_a_at: usize) -> (Context, ckb_testtool::ckb_types::core::TransactionView) {
    let mut context = Context::default();
    let owner_a = wallet_lock(&mut context, b"owner-a");
    let owner_b = wallet_lock(&mut context, b"owner-b");
    let recipient_a = wallet_lock(&mut context, b"recipient-a");
    let recipient_b = wallet_lock(&mut context, b"recipient-b");
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let mature = since(ABS_EPOCH, 200, 0, 1);

    let lock_out_point = context.deploy_cell_by_name("tranfr-lock");
    let lock_a = context
        .build_script(&lock_out_point, args_for(&prefix_of(&owner_a), &prefix_of(&recipient_a), deadline))
        .expect("script a");
    let lock_b = context
        .build_script(&lock_out_point, args_for(&prefix_of(&owner_b), &prefix_of(&recipient_b), deadline))
        .expect("script b");
    let always = context.deploy_cell(ALWAYS_SUCCESS.clone());
    let type_script = context.build_script(&always, Bytes::from_static(b"udt")).expect("type script");

    let typed_input = |ctx: &mut Context, lock: &Script, capacity: u64| {
        let co = CellOutput::new_builder()
            .capacity(capacity)
            .lock(lock.clone())
            .type_(Some(type_script.clone()).pack())
            .build();
        let out_point = ctx.create_cell(co, Bytes::new());
        CellInput::new_builder().previous_output(out_point).since(Pack::<Uint64>::pack(&mature)).build()
    };
    let a0 = typed_input(&mut context, &lock_a, 300);
    let b1 = typed_input(&mut context, &lock_b, 400);
    let a2 = typed_input(&mut context, &lock_a, 200);
    let plain_input = |ctx: &mut Context, lock: &Script| {
        let out_point = ctx.create_cell(
            CellOutput::new_builder().capacity(1000u64).lock(lock.clone()).build(),
            Bytes::new(),
        );
        CellInput::new_builder().previous_output(out_point).build()
    };
    let auth_a = plain_input(&mut context, &recipient_a);
    let auth_b = plain_input(&mut context, &recipient_b);

    // Outputs 0..3: group A's refund (500 = 300 + 200) at `refund_a_at`,
    // group B's refund (400) at index 1, and a recipient token cell in the
    // remaining slot of 0 and 2. Outputs 3 and 4 hold the other tokens.
    let token_cell = |lock: &Script| {
        CellOutput::new_builder()
            .capacity(142u64)
            .lock(lock.clone())
            .type_(Some(type_script.clone()).pack())
            .build()
    };
    let refund_a = CellOutput::new_builder().capacity(500u64).lock(owner_a).build();
    let refund_b = CellOutput::new_builder().capacity(400u64).lock(owner_b).build();
    let mut slots: Vec<(CellOutput, Bytes)> = vec![
        (token_cell(&recipient_a), token(1)),
        (refund_b, Bytes::new()),
        (token_cell(&recipient_a), token(3)),
    ];
    slots[refund_a_at] = (refund_a, Bytes::new());
    slots.push((token_cell(&recipient_b), token(2)));

    let mut builder = TransactionBuilder::default()
        .input(a0)
        .input(b1)
        .input(a2)
        .input(auth_a)
        .input(auth_b);
    for (output, data) in slots {
        builder = builder.output(output).output_data(data.pack());
    }
    let tx = context.complete_tx(builder.build());
    (context, tx)
}

#[test]
fn interleaved_groups_each_refund_at_their_own_first_input_index() {
    let (context, tx) = interleaved_groups_tx(0);
    verify(&context, &tx).expect("A refunded at index 0 and B at index 1 should pass");
}

#[test]
fn interleaved_groups_refund_at_a_later_input_index_fails() {
    // Group A's refund moved to index 2, the index of A's *second* input. The
    // anchor is the lowest index, 0, which now holds a recipient token cell.
    let (context, tx) = interleaved_groups_tx(2);
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_INSUFFICIENT_OWNER_REFUND);
}

#[test]
fn recipient_plain_claim_unaffected_by_refund_rule() {
    // A plain CKB cell (no type script) is still taken in full by the
    // recipient, with no owner refund — the pre-existing behaviour.
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let mature = since(ABS_EPOCH, 200, 0, 1);
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);

    let tx = build_tx(
        &mut context,
        args,
        &[TranfrInput { since: mature, typed: false, capacity: 300 }],
        &[recipient.clone()],
        &[plain_output(recipient, 300)],
    );
    verify(&context, &tx).expect("plain claim should pass with no owner refund");
}

// ── Cross-group refund anchoring: additional coverage (issue #1) ──────────────

#[test]
fn recipient_typed_claim_anchor_output_belongs_to_someone_else_fails() {
    // The anchor output (output 0, this group's own first input index) exists
    // and has plenty of capacity, but is locked to a third party, not the
    // owner prefix: `load_cell_lock_hash` succeeds but the prefix compare
    // fails, taking the `Ok(_) => 0` branch of `verify_recipient_refund`.
    let mut context = Context::default();
    let owner = wallet_lock(&mut context, b"owner");
    let recipient = wallet_lock(&mut context, b"recipient");
    let stranger = wallet_lock(&mut context, b"stranger");
    let (owner_prefix, recipient_prefix) = (prefix_of(&owner), prefix_of(&recipient));
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let mature = since(ABS_EPOCH, 200, 0, 1);
    let args = args_for(&owner_prefix, &recipient_prefix, deadline);

    let tx = build_tx(
        &mut context,
        args,
        &[TranfrInput { since: mature, typed: true, capacity: 300 }],
        &[recipient.clone()],
        &[
            plain_output(stranger, 10_000),
            TxOutput { lock: recipient, typed: true, capacity: 142, data: token(1) },
        ],
    );
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_INSUFFICIENT_OWNER_REFUND);
}

#[test]
fn recipient_typed_claim_anchor_index_past_last_output_fails() {
    // Two script groups: group A spends via the owner path (no refund gate
    // at all) and occupies global input index 0, so group B's own first
    // input lands at global index 1. The transaction has only one output
    // (index 0), so group B's anchor lookup (`load_cell_lock_hash(1,
    // Source::Output)`) hits `SysError::IndexOutOfBound`, taking the
    // `Err(SysError::IndexOutOfBound) => 0` branch -- distinct from the
    // "wrong lock" and "underpaid" branches covered elsewhere.
    let mut context = Context::default();
    let owner_a = wallet_lock(&mut context, b"owner-a");
    let owner_b = wallet_lock(&mut context, b"owner-b");
    let recipient_b = wallet_lock(&mut context, b"recipient-b");
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let mature = since(ABS_EPOCH, 200, 0, 1);

    let args_a = args_for(&prefix_of(&owner_a), &prefix_of(&wallet_lock(&mut context, b"recipient-a")), deadline);
    let args_b = args_for(&prefix_of(&owner_b), &prefix_of(&recipient_b), deadline);

    let lock_out_point_a = context.deploy_cell_by_name("tranfr-lock");
    let lock_a = context.build_script(&lock_out_point_a, args_a).expect("script a");
    let lock_out_point_b = context.deploy_cell_by_name("tranfr-lock");
    let lock_b = context.build_script(&lock_out_point_b, args_b).expect("script b");
    let always = context.deploy_cell(ALWAYS_SUCCESS.clone());
    let type_script = context
        .build_script(&always, Bytes::from_static(b"udt"))
        .expect("type script");

    let typed_cell = |ctx: &mut Context, lock: &Script, capacity: u64| {
        let co = CellOutput::new_builder()
            .capacity(capacity)
            .lock(lock.clone())
            .type_(Some(type_script.clone()).pack())
            .build();
        ctx.create_cell(co, Bytes::new())
    };

    let input_a = typed_cell(&mut context, &lock_a, 500); // owner path: no refund needed
    let input_b = typed_cell(&mut context, &lock_b, 300); // recipient path: needs a refund
    let extra_a = context.create_cell(
        CellOutput::new_builder().capacity(1000u64).lock(owner_a.clone()).build(),
        Bytes::new(),
    );
    let extra_b = context.create_cell(
        CellOutput::new_builder().capacity(1000u64).lock(recipient_b.clone()).build(),
        Bytes::new(),
    );
    let since_input = |out_point: ckb_testtool::ckb_types::packed::OutPoint, s: u64| {
        CellInput::new_builder().previous_output(out_point).since(Pack::<Uint64>::pack(&s)).build()
    };

    let builder = TransactionBuilder::default()
        .input(since_input(input_a, mature)) // group A, global index 0
        .input(since_input(input_b, mature)) // group B, global index 1
        .input(CellInput::new_builder().previous_output(extra_a).build())
        .input(CellInput::new_builder().previous_output(extra_b).build())
        // Only one output: group A (owner path) needs none, and this is NOT
        // an owner_b-locked refund for group B.
        .output(CellOutput::new_builder().capacity(500u64).lock(owner_a).build())
        .output_data(Bytes::new().pack());
    let tx = context.complete_tx(builder.build());
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_INSUFFICIENT_OWNER_REFUND);
}

#[test]
fn two_recipient_groups_with_different_owners_refund_independently() {
    // Two script groups with DIFFERENT owners (not just different
    // recipients, as in the shared-owner double-count test). Each group's
    // anchor output must be locked to its OWN owner prefix; one group's
    // refund can never be satisfied by an output locked to the other
    // group's owner.
    let mut context = Context::default();
    let owner_a = wallet_lock(&mut context, b"owner-a");
    let owner_b = wallet_lock(&mut context, b"owner-b");
    let recipient_a = wallet_lock(&mut context, b"recipient-a");
    let recipient_b = wallet_lock(&mut context, b"recipient-b");
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let mature = since(ABS_EPOCH, 200, 0, 1);

    let args_a = args_for(&prefix_of(&owner_a), &prefix_of(&recipient_a), deadline);
    let args_b = args_for(&prefix_of(&owner_b), &prefix_of(&recipient_b), deadline);

    let lock_out_point_a = context.deploy_cell_by_name("tranfr-lock");
    let lock_a = context.build_script(&lock_out_point_a, args_a).expect("script a");
    let lock_out_point_b = context.deploy_cell_by_name("tranfr-lock");
    let lock_b = context.build_script(&lock_out_point_b, args_b).expect("script b");
    let always = context.deploy_cell(ALWAYS_SUCCESS.clone());
    let type_script = context
        .build_script(&always, Bytes::from_static(b"udt"))
        .expect("type script");

    let typed_cell = |ctx: &mut Context, lock: &Script, capacity: u64| {
        let co = CellOutput::new_builder()
            .capacity(capacity)
            .lock(lock.clone())
            .type_(Some(type_script.clone()).pack())
            .build();
        ctx.create_cell(co, Bytes::new())
    };

    let input_a = typed_cell(&mut context, &lock_a, 300);
    let input_b = typed_cell(&mut context, &lock_b, 400);
    let extra_a = context.create_cell(
        CellOutput::new_builder().capacity(1000u64).lock(recipient_a.clone()).build(),
        Bytes::new(),
    );
    let extra_b = context.create_cell(
        CellOutput::new_builder().capacity(1000u64).lock(recipient_b.clone()).build(),
        Bytes::new(),
    );
    let since_input = |out_point: ckb_testtool::ckb_types::packed::OutPoint, s: u64| {
        CellInput::new_builder().previous_output(out_point).since(Pack::<Uint64>::pack(&s)).build()
    };

    // Each group's own owner refunded at its own anchor: passes.
    let builder = TransactionBuilder::default()
        .input(since_input(input_a.clone(), mature))
        .input(since_input(input_b.clone(), mature))
        .input(CellInput::new_builder().previous_output(extra_a.clone()).build())
        .input(CellInput::new_builder().previous_output(extra_b.clone()).build())
        .output(CellOutput::new_builder().capacity(300u64).lock(owner_a.clone()).build())
        .output_data(Bytes::new().pack())
        .output(CellOutput::new_builder().capacity(400u64).lock(owner_b.clone()).build())
        .output_data(Bytes::new().pack())
        .output(
            CellOutput::new_builder()
                .capacity(142u64)
                .lock(recipient_a.clone())
                .type_(Some(type_script.clone()).pack())
                .build(),
        )
        .output_data(token(1).pack())
        .output(
            CellOutput::new_builder()
                .capacity(142u64)
                .lock(recipient_b.clone())
                .type_(Some(type_script.clone()).pack())
                .build(),
        )
        .output_data(token(2).pack());
    let tx = context.complete_tx(builder.build());
    verify(&context, &tx).expect("each group refunded by its own owner at its own anchor should pass");

    // Swap the anchor outputs' locks: group A's anchor is now locked to
    // owner_b (not owner_a), and vice versa. Neither group's owner prefix
    // matches the output at its own anchor index, so both fail.
    let builder = TransactionBuilder::default()
        .input(since_input(input_a, mature))
        .input(since_input(input_b, mature))
        .input(CellInput::new_builder().previous_output(extra_a).build())
        .input(CellInput::new_builder().previous_output(extra_b).build())
        .output(CellOutput::new_builder().capacity(300u64).lock(owner_b).build())
        .output_data(Bytes::new().pack())
        .output(CellOutput::new_builder().capacity(400u64).lock(owner_a).build())
        .output_data(Bytes::new().pack())
        .output(
            CellOutput::new_builder()
                .capacity(142u64)
                .lock(recipient_a)
                .type_(Some(type_script.clone()).pack())
                .build(),
        )
        .output_data(token(1).pack())
        .output(
            CellOutput::new_builder()
                .capacity(142u64)
                .lock(recipient_b)
                .type_(Some(type_script).pack())
                .build(),
        )
        .output_data(token(2).pack());
    let tx = context.complete_tx(builder.build());
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_INSUFFICIENT_OWNER_REFUND);
}

#[test]
fn two_recipient_groups_one_typed_anchor_rejects_the_transaction() {
    // Two groups with different owners, each refunded at its own anchor with
    // enough capacity. Group A's refund is plain, group B's carries a type
    // script, so B's check fails and so does the transaction; with B's refund
    // made plain the same transaction passes.
    let mut context = Context::default();
    let owner_a = wallet_lock(&mut context, b"owner-a");
    let owner_b = wallet_lock(&mut context, b"owner-b");
    let recipient_a = wallet_lock(&mut context, b"recipient-a");
    let recipient_b = wallet_lock(&mut context, b"recipient-b");
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let mature = since(ABS_EPOCH, 200, 0, 1);

    let lock_out_point = context.deploy_cell_by_name("tranfr-lock");
    let lock_a = context
        .build_script(&lock_out_point, args_for(&prefix_of(&owner_a), &prefix_of(&recipient_a), deadline))
        .expect("script a");
    let lock_b = context
        .build_script(&lock_out_point, args_for(&prefix_of(&owner_b), &prefix_of(&recipient_b), deadline))
        .expect("script b");
    let always = context.deploy_cell(ALWAYS_SUCCESS.clone());
    let type_script = context
        .build_script(&always, Bytes::from_static(b"udt"))
        .expect("type script");

    let mut typed_input = |lock: &Script, capacity: u64| {
        let co = CellOutput::new_builder()
            .capacity(capacity)
            .lock(lock.clone())
            .type_(Some(type_script.clone()).pack())
            .build();
        context.create_cell(co, Bytes::new())
    };
    let input_a = typed_input(&lock_a, 300);
    let input_b = typed_input(&lock_b, 400);
    let extra_a = context.create_cell(
        CellOutput::new_builder().capacity(1000u64).lock(recipient_a.clone()).build(),
        Bytes::new(),
    );
    let extra_b = context.create_cell(
        CellOutput::new_builder().capacity(1000u64).lock(recipient_b.clone()).build(),
        Bytes::new(),
    );

    let build = |context: &mut Context, b_refund_typed: bool| {
        let mut b_refund = CellOutput::new_builder().capacity(400u64).lock(owner_b.clone());
        if b_refund_typed {
            b_refund = b_refund.type_(Some(type_script.clone()).pack());
        }
        let since_input = |out_point: OutPoint| {
            CellInput::new_builder().previous_output(out_point).since(Pack::<Uint64>::pack(&mature)).build()
        };
        let token_out = |lock: &Script| {
            CellOutput::new_builder()
                .capacity(142u64)
                .lock(lock.clone())
                .type_(Some(type_script.clone()).pack())
                .build()
        };
        let builder = TransactionBuilder::default()
            .input(since_input(input_a.clone()))
            .input(since_input(input_b.clone()))
            .input(CellInput::new_builder().previous_output(extra_a.clone()).build())
            .input(CellInput::new_builder().previous_output(extra_b.clone()).build())
            .output(CellOutput::new_builder().capacity(300u64).lock(owner_a.clone()).build())
            .output_data(Bytes::new().pack())
            .output(b_refund.build())
            .output_data(Bytes::new().pack())
            .output(token_out(&recipient_a))
            .output_data(token(1).pack())
            .output(token_out(&recipient_b))
            .output_data(token(2).pack());
        context.complete_tx(builder.build())
    };

    let tx = build(&mut context, true);
    assert_error_code(&verify(&context, &tx).unwrap_err(), ERR_TYPED_OWNER_REFUND);
    let tx = build(&mut context, false);
    verify(&context, &tx).expect("with both refunds plain the same transaction passes");
}

#[test]
fn mixed_owner_and_recipient_paths_across_groups_do_not_interfere() {
    // Group A is spent via the OWNER path (an owner-locked input is
    // present), so its typed input needs no refund at all -- the refund
    // gate is recipient-path-only. Group B is spent via the RECIPIENT path
    // in the same transaction and must still satisfy its own refund at its
    // own anchor. The two groups' authorization paths must not interfere.
    let mut context = Context::default();
    let owner_a = wallet_lock(&mut context, b"owner-a");
    let recipient_a_unused = wallet_lock(&mut context, b"recipient-a");
    let owner_b = wallet_lock(&mut context, b"owner-b");
    let recipient_b = wallet_lock(&mut context, b"recipient-b");
    let deadline = since(ABS_EPOCH, 100, 1, 4);
    let mature = since(ABS_EPOCH, 200, 0, 1);

    let args_a = args_for(&prefix_of(&owner_a), &prefix_of(&recipient_a_unused), deadline);
    let args_b = args_for(&prefix_of(&owner_b), &prefix_of(&recipient_b), deadline);

    let lock_out_point_a = context.deploy_cell_by_name("tranfr-lock");
    let lock_a = context.build_script(&lock_out_point_a, args_a).expect("script a");
    let lock_out_point_b = context.deploy_cell_by_name("tranfr-lock");
    let lock_b = context.build_script(&lock_out_point_b, args_b).expect("script b");
    let always = context.deploy_cell(ALWAYS_SUCCESS.clone());
    let type_script = context
        .build_script(&always, Bytes::from_static(b"udt"))
        .expect("type script");

    let typed_cell = |ctx: &mut Context, lock: &Script, capacity: u64| {
        let co = CellOutput::new_builder()
            .capacity(capacity)
            .lock(lock.clone())
            .type_(Some(type_script.clone()).pack())
            .build();
        ctx.create_cell(co, Bytes::new())
    };

    // Group A's own first input is global index 0; group B's is index 1.
    let input_a = typed_cell(&mut context, &lock_a, 500);
    let input_b = typed_cell(&mut context, &lock_b, 300);
    let extra_owner_a = context.create_cell(
        CellOutput::new_builder().capacity(1000u64).lock(owner_a).build(),
        Bytes::new(),
    );
    let extra_recipient_b = context.create_cell(
        CellOutput::new_builder().capacity(1000u64).lock(recipient_b.clone()).build(),
        Bytes::new(),
    );
    let since_input = |out_point: ckb_testtool::ckb_types::packed::OutPoint, s: u64| {
        CellInput::new_builder().previous_output(out_point).since(Pack::<Uint64>::pack(&s)).build()
    };

    // Output 0 (group A's anchor) is just the recipient's tokens -- no
    // owner refund at all, which is fine since A took the owner path.
    // Output 1 (group B's anchor) refunds owner_b in full.
    let builder = TransactionBuilder::default()
        .input(since_input(input_a, mature))
        .input(since_input(input_b, mature))
        .input(CellInput::new_builder().previous_output(extra_owner_a).build())
        .input(CellInput::new_builder().previous_output(extra_recipient_b).build())
        .output(
            CellOutput::new_builder()
                .capacity(500u64)
                .lock(recipient_b.clone())
                .type_(Some(type_script.clone()).pack())
                .build(),
        )
        .output_data(token(9).pack())
        .output(CellOutput::new_builder().capacity(300u64).lock(owner_b).build())
        .output_data(Bytes::new().pack())
        .output(
            CellOutput::new_builder()
                .capacity(142u64)
                .lock(recipient_b)
                .type_(Some(type_script).pack())
                .build(),
        )
        .output_data(token(2).pack());
    let tx = context.complete_tx(builder.build());
    verify(&context, &tx).expect("owner-path group A needs no refund; recipient-path group B's own refund suffices");
}
