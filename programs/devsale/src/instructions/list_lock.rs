use anchor_lang::prelude::*;

use crate::{constants::*, events::Listed, state::{Listing, ListingCounter}, streamflow};

#[event_cpi]
#[derive(Accounts)]
pub struct ListLock<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
    /// CHECK: Streamflow contract; owner, size and flags checked in streamflow::check_lock
    pub contract: UncheckedAccount<'info>,
    /// CHECK: must be the contract's mint and a classic SPL mint; checked in streamflow::check_lock
    pub mint: UncheckedAccount<'info>,
    #[account(
        init,
        payer = seller,
        space = 8 + Listing::INIT_SPACE,
        seeds = [LISTING_SEED, contract.key().as_ref()],
        bump
    )]
    pub listing: Account<'info, Listing>,
    #[account(
        init_if_needed,
        payer = seller,
        space = 8 + ListingCounter::INIT_SPACE,
        seeds = [COUNTER_SEED, contract.key().as_ref()],
        bump
    )]
    pub counter: Account<'info, ListingCounter>,
    pub system_program: Program<'info, System>,
}

pub fn handle_list_lock(ctx: Context<ListLock>) -> Result<()> {
    let a = &ctx.accounts;
    streamflow::check_lock(&a.seller.key(), &a.contract, &a.mint)?;
    let nonce = ctx.accounts.counter.next(ctx.bumps.counter)?;
    let a = &ctx.accounts;
    let listing = Listing {
        kind: KIND_LOCK,
        seller: a.seller.key(),
        asset: a.contract.key(),
        share_bps: MAX_SHARE_BPS,
        nonce,
        created_at: Clock::get()?.unix_timestamp,
        bump: ctx.bumps.listing,
    };
    emit_cpi!(Listed {
        listing: a.listing.key(),
        kind: KIND_LOCK,
        asset: listing.asset,
        seller: listing.seller,
        share_bps: MAX_SHARE_BPS,
    });
    ctx.accounts.listing.set_inner(listing);
    Ok(())
}
