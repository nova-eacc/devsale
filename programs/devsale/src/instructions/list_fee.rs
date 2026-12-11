use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::DevsaleError,
    events::Listed,
    pump::{self, PUMP, PUMP_FEES},
    state::{Listing, ListingCounter},
};

#[event_cpi]
#[derive(Accounts)]
pub struct ListFee<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
    /// CHECK: owner checked in pump::check_fee_right; it seeds the curve and config PDAs
    pub mint: UncheckedAccount<'info>,
    /// CHECK: pump BondingCurve PDA; owner and discriminator checked in pump::check_fee_right
    #[account(seeds = [b"bonding-curve", mint.key().as_ref()], bump, seeds::program = PUMP)]
    pub bonding_curve: UncheckedAccount<'info>,
    /// CHECK: pump_fees SharingConfig PDA, may be uninitialized; checked in pump::check_fee_right
    #[account(seeds = [b"sharing-config", mint.key().as_ref()], bump, seeds::program = PUMP_FEES)]
    pub sharing_config: UncheckedAccount<'info>,
    /// CHECK: canonical PumpSwap pool; read and checked only for graduated coins
    pub pool: UncheckedAccount<'info>,
    #[account(
        init,
        payer = seller,
        space = 8 + Listing::INIT_SPACE,
        seeds = [LISTING_SEED, mint.key().as_ref()],
        bump
    )]
    pub listing: Account<'info, Listing>,
    #[account(
        init_if_needed,
        payer = seller,
        space = 8 + ListingCounter::INIT_SPACE,
        seeds = [COUNTER_SEED, mint.key().as_ref()],
        bump
    )]
    pub counter: Account<'info, ListingCounter>,
    pub system_program: Program<'info, System>,
}

pub fn handle_list_fee(ctx: Context<ListFee>, share_bps: u16) -> Result<()> {
    require!((1..=MAX_SHARE_BPS).contains(&share_bps), DevsaleError::InvalidShare);
    let a = &ctx.accounts;
    pump::check_fee_right(&a.seller.key(), &a.mint, &a.bonding_curve, &a.sharing_config, &a.pool)?;
    let nonce = ctx.accounts.counter.next(ctx.bumps.counter)?;
    let a = &ctx.accounts;
    let listing = Listing {
        kind: KIND_FEE,
        seller: a.seller.key(),
        asset: a.mint.key(),
        share_bps,
        nonce,
        created_at: Clock::get()?.unix_timestamp,
        bump: ctx.bumps.listing,
    };
    emit_cpi!(Listed {
        listing: a.listing.key(),
        kind: KIND_FEE,
        asset: listing.asset,
        seller: listing.seller,
        share_bps,
    });
    ctx.accounts.listing.set_inner(listing);
    Ok(())
}
