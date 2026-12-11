use anchor_lang::prelude::*;

use crate::{
    constants::{FEE_BPS, MAX_SHARE_BPS},
    error::DevsaleError,
    state::Bid,
};

pub struct Payout {
    pub price: u64,
    pub fee: u64,
}

pub fn settle<'info>(
    bid: &Account<'info, Bid>,
    seller: &AccountInfo<'info>,
    fee_recipient: &AccountInfo<'info>,
) -> Result<Payout> {
    let price = bid.amount;
    let fee = u64::try_from(u128::from(price) * u128::from(FEE_BPS) / u128::from(MAX_SHARE_BPS))
        .map_err(|_| DevsaleError::Overflow)?;
    let to_seller = price.checked_sub(fee).ok_or(DevsaleError::Overflow)?;
    bid.sub_lamports(price)?;
    seller.add_lamports(to_seller)?;
    fee_recipient.add_lamports(fee)?;
    Ok(Payout { price, fee })
}
