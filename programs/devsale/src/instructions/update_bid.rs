use anchor_lang::{prelude::*, system_program};

use crate::{
    constants::*,
    error::DevsaleError,
    events::BidUpdated,
    instructions::place_bid::lock_remaining,
    state::{Bid, Listing},
};

#[event_cpi]
#[derive(Accounts)]
pub struct UpdateBid<'info> {
    #[account(mut)]
    pub bidder: Signer<'info>,
    #[account(seeds = [LISTING_SEED, listing.asset.as_ref()], bump = listing.bump)]
    pub listing: Account<'info, Listing>,
    #[account(
        mut,
        seeds = [BID_SEED, listing.key().as_ref(), bidder.key().as_ref()],
        bump = bid.bump
    )]
    pub bid: Account<'info, Bid>,
    /// CHECK: the listed Streamflow contract; required for lock listings, omitted for fee listings
    pub contract: Option<UncheckedAccount<'info>>,
    pub system_program: Program<'info, System>,
}

pub fn handle_update_bid(ctx: Context<UpdateBid>, new_amount: u64, min_lock_remaining: u64) -> Result<()> {
    let a = &ctx.accounts;
    require!(new_amount >= MIN_BID, DevsaleError::BidTooLow);
    require!(a.bid.matches(&a.listing), DevsaleError::StaleBid);
    let lock_remaining = lock_remaining(&a.listing, a.contract.as_ref(), min_lock_remaining)?;
    let old = a.bid.amount;
    if new_amount > old {
        system_program::transfer(
            CpiContext::new(
                System::id(),
                system_program::Transfer { from: a.bidder.to_account_info(), to: a.bid.to_account_info() },
            ),
            new_amount - old,
        )?;
    } else if new_amount < old {
        a.bid.sub_lamports(old - new_amount)?;
        a.bidder.add_lamports(old - new_amount)?;
    }
    let bid = &mut ctx.accounts.bid;
    bid.amount = new_amount;
    bid.lock_remaining = lock_remaining;
    bid.updated_at = Clock::get()?.unix_timestamp;
    emit_cpi!(BidUpdated { listing: bid.listing, bidder: bid.bidder, amount: new_amount });
    Ok(())
}
