use anchor_lang::prelude::*;

use crate::{constants::BID_SEED, events::BidWithdrawn, state::Bid};

#[event_cpi]
#[derive(Accounts)]
pub struct WithdrawBid<'info> {
    #[account(mut)]
    pub bidder: Signer<'info>,
    #[account(
        mut,
        close = bidder,
        seeds = [BID_SEED, bid.listing.as_ref(), bidder.key().as_ref()],
        bump = bid.bump
    )]
    pub bid: Account<'info, Bid>,
}

pub fn handle_withdraw_bid(ctx: Context<WithdrawBid>) -> Result<()> {
    let bid = &ctx.accounts.bid;
    emit_cpi!(BidWithdrawn { listing: bid.listing, bidder: bid.bidder, amount: bid.amount });
    Ok(())
}
