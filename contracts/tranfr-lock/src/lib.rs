// lib.rs — compiled when building with `library` or `native-simulator` feature.
// Re-exports everything from main.rs so the test harness can access error
// codes, types, and since_cmp functions by name.

#![cfg_attr(not(feature = "library"), no_std)]
#![allow(special_module_name)]
#![allow(unused_attributes)]

extern crate alloc;

#[cfg(feature = "library")]
mod main;
#[cfg(feature = "library")]
pub use main::program_entry;
#[cfg(feature = "library")]
pub use main::{
    any_input_lock_hash_has_prefix, load_and_parse_args, parse_tranfr_args, TranfrArgs, ARGS_LEN,
    LOCK_HASH_PREFIX_LEN,
};
#[cfg(feature = "library")]
pub use main::{
    ERR_ARGS_LEN, ERR_INSUFFICIENT_OWNER_REFUND, ERR_LOAD_CELL, ERR_LOAD_GROUP, ERR_LOAD_SCRIPT,
    ERR_LOAD_SINCE, ERR_NO_AUTHORIZING_INPUT, ERR_OVERFLOW, ERR_RELATIVE_SINCE,
    ERR_SINCE_NOT_ELIGIBLE, ERR_TYPED_OWNER_REFUND,
};
#[cfg(feature = "library")]
pub use main::{epoch_number_with_fraction_cmp, recipient_path_eligible, since_value_satisfied};
