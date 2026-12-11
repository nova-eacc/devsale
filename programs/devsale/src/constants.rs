use anchor_lang::prelude::*;

/// The one address that receives the platform fee (nova's wallet).
#[constant]
pub const FEE_RECIPIENT: Pubkey = pubkey!("6YX6sioVvZ3ZMB143VY98hRFT4kjNUv9Uh2S7S8X3Riy");

/// Without the `placeholder-fee-recipient` feature, which only the test build enables,
/// the crate refuses to compile while `FEE_RECIPIENT` is still the placeholder.
#[cfg(not(feature = "placeholder-fee-recipient"))]
const _: () = {
    let placeholder = pubkey!("FeeRecipientPLACEHoLDER11111111111111111111");
    let (a, b) = (FEE_RECIPIENT.as_array(), placeholder.as_array());
    let mut i = 0;
    let mut same = true;
    while i < 32 {
        same &= a[i] == b[i];
        i += 1;
    }
    assert!(!same, "FEE_RECIPIENT is still the placeholder; set the real fee address (see programs/devsale/README.md)");
};

#[constant]
pub const FEE_BPS: u64 = 1_000;

#[constant]
pub const MIN_BID: u64 = 10_000_000;

#[constant]
pub const MAX_SHARE_BPS: u16 = 10_000;

#[constant]
pub const LISTING_SEED: &[u8] = b"listing";

#[constant]
pub const BID_SEED: &[u8] = b"bid";

#[constant]
pub const COUNTER_SEED: &[u8] = b"counter";

#[constant]
pub const KIND_FEE: u8 = 0;

#[constant]
pub const KIND_LOCK: u8 = 1;
