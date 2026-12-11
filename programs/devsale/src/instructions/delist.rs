use anchor_lang::prelude::*;

use crate::{constants::LISTING_SEED, events::Delisted, state::Listing};

#[event_cpi]
#[derive(Accounts)]
pub struct Delist<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
    #[account(
        mut,
        close = seller,
        has_one = seller,
        seeds = [LISTING_SEED, listing.asset.as_ref()],
        bump = listing.bump
    )]
    pub listing: Account<'info, Listing>,
}

pub fn handle_delist(ctx: Context<Delist>) -> Result<()> {
    emit_cpi!(Delisted { listing: ctx.accounts.listing.key() });
    Ok(())
}
