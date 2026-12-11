use anchor_lang::{prelude::*, system_program};

use crate::{
    constants::*,
    error::DevsaleError,
    events::BidPlaced,
    state::{Bid, Listing},
    streamflow,
};

#[event_cpi]
#[derive(Accounts)]
pub struct PlaceBid<'info> {
    #[account(mut)]
    pub bidder: Signer<'info>,
    #[account(seeds = [LISTING_SEED, listing.asset.as_ref()], bump = listing.bump)]
    pub listing: Account<'info, Listing>,
    #[account(
        init,
        payer = bidder,
        space = 8 + Bid::INIT_SPACE,
        seeds = [BID_SEED, listing.key().as_ref(), bidder.key().as_ref()],
        bump
    )]
    pub bid: Account<'info, Bid>,
    /// CHECK: the listed Streamflow contract; required for lock listings, omitted for fee listings
    pub contract: Option<UncheckedAccount<'info>>,
    pub system_program: Program<'info, System>,
}

/// Tokens left in a listed lock, checked against the bidder's floor; 0 for a fee listing.
pub fn lock_remaining(listing: &Listing, contract: Option<&UncheckedAccount>, min_lock_remaining: u64) -> Result<u64> {
    if listing.kind != KIND_LOCK {
        return Ok(0);
    }
    let contract = contract.ok_or(DevsaleError::LockContractMissing)?;
    require_keys_eq!(contract.key(), listing.asset, DevsaleError::InvalidLock);
    let remaining = streamflow::remaining(contract)?;
    require!(remaining >= min_lock_remaining, DevsaleError::LockBelowMinRemaining);
    Ok(remaining)
}

pub fn handle_place_bid(ctx: Context<PlaceBid>, amount: u64, min_lock_remaining: u64) -> Result<()> {
    let a = &ctx.accounts;
    require!(amount >= MIN_BID, DevsaleError::BidTooLow);
    require_keys_neq!(a.bidder.key(), a.listing.seller, DevsaleError::SelfBid);
    let lock_remaining = lock_remaining(&a.listing, a.contract.as_ref(), min_lock_remaining)?;
    system_program::transfer(
        CpiContext::new(
            System::id(),
            system_program::Transfer { from: a.bidder.to_account_info(), to: a.bid.to_account_info() },
        ),
        amount,
    )?;
    let now = Clock::get()?.unix_timestamp;
    let bid = Bid {
        listing: a.listing.key(),
        bidder: a.bidder.key(),
        amount,
        listing_nonce: a.listing.nonce,
        share_bps: a.listing.share_bps,
        lock_remaining,
        created_at: now,
        updated_at: now,
        bump: ctx.bumps.bid,
    };
    emit_cpi!(BidPlaced { listing: bid.listing, bidder: bid.bidder, amount });
    ctx.accounts.bid.set_inner(bid);
    Ok(())
}
