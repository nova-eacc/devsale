pub mod constants;
pub mod error;
pub mod events;
pub mod instructions;
pub mod payout;
pub mod pump;
pub mod state;
pub mod streamflow;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("6qCMTDJWKKspLU39n2NW647QN9Du1ix4bngFCULmzSi");

#[cfg(not(feature = "no-entrypoint"))]
solana_security_txt::security_txt! {
    name: "devsale",
    project_url: "https://devsale.fun",
    contacts: "link:https://x.com/nova_eacc",
    policy: "https://github.com/nova-eacc/devsale/blob/main/SECURITY.md",
    preferred_languages: "en",
    source_code: "https://github.com/nova-eacc/devsale"
}

#[program]
pub mod devsale {
    use super::*;

    pub fn list_fee(ctx: Context<ListFee>, share_bps: u16) -> Result<()> {
        instructions::list_fee::handle_list_fee(ctx, share_bps)
    }

    pub fn list_lock(ctx: Context<ListLock>) -> Result<()> {
        instructions::list_lock::handle_list_lock(ctx)
    }

    pub fn delist(ctx: Context<Delist>) -> Result<()> {
        instructions::delist::handle_delist(ctx)
    }

    pub fn place_bid(ctx: Context<PlaceBid>, amount: u64, min_lock_remaining: u64) -> Result<()> {
        instructions::place_bid::handle_place_bid(ctx, amount, min_lock_remaining)
    }

    pub fn update_bid(ctx: Context<UpdateBid>, new_amount: u64, min_lock_remaining: u64) -> Result<()> {
        instructions::update_bid::handle_update_bid(ctx, new_amount, min_lock_remaining)
    }

    pub fn withdraw_bid(ctx: Context<WithdrawBid>) -> Result<()> {
        instructions::withdraw_bid::handle_withdraw_bid(ctx)
    }

    pub fn accept_fee_bid<'info>(ctx: Context<'info, AcceptFeeBid<'info>>, min_amount: u64) -> Result<()> {
        instructions::accept_fee_bid::handle_accept_fee_bid(ctx, min_amount)
    }

    pub fn accept_lock_bid(ctx: Context<AcceptLockBid>, min_amount: u64) -> Result<()> {
        instructions::accept_lock_bid::handle_accept_lock_bid(ctx, min_amount)
    }
}
