use anchor_lang::{
    prelude::*,
    solana_program::{instruction::Instruction, program::invoke, rent},
};

use crate::{
    constants::*,
    error::DevsaleError,
    events::Sold,
    payout,
    pump::{ASSOCIATED_TOKEN_PROGRAM, TOKEN_PROGRAM},
    state::{Bid, Listing},
    streamflow::{self, STREAMFLOW, TRANSFER_RECIPIENT},
};

#[event_cpi]
#[derive(Accounts)]
pub struct AcceptLockBid<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
    /// CHECK: the bid's owner; becomes the lock recipient and receives the bid's rent
    #[account(mut)]
    pub bidder: UncheckedAccount<'info>,
    #[account(
        mut,
        close = seller,
        has_one = seller,
        seeds = [LISTING_SEED, contract.key().as_ref()],
        bump = listing.bump,
        constraint = listing.kind == KIND_LOCK @ DevsaleError::WrongListingKind
    )]
    pub listing: Box<Account<'info, Listing>>,
    #[account(
        mut,
        close = bidder,
        has_one = bidder,
        has_one = listing,
        seeds = [BID_SEED, listing.key().as_ref(), bidder.key().as_ref()],
        bump = bid.bump
    )]
    pub bid: Box<Account<'info, Bid>>,
    /// CHECK: fixed platform fee address
    #[account(mut, address = FEE_RECIPIENT)]
    pub fee_recipient: UncheckedAccount<'info>,
    /// CHECK: Streamflow contract; checked in streamflow::check_lock
    #[account(mut)]
    pub contract: UncheckedAccount<'info>,
    /// CHECK: the contract's classic SPL mint; checked in streamflow::check_lock
    pub mint: UncheckedAccount<'info>,
    /// CHECK: the bidder's ATA for the mint; Streamflow creates it if missing
    #[account(
        mut,
        seeds = [bidder.key().as_ref(), TOKEN_PROGRAM.as_ref(), mint.key().as_ref()],
        bump,
        seeds::program = ASSOCIATED_TOKEN_PROGRAM
    )]
    pub bidder_tokens: UncheckedAccount<'info>,
    /// CHECK: rent sysvar
    #[account(address = rent::ID)]
    pub rent: UncheckedAccount<'info>,
    /// CHECK: SPL Token program
    #[account(address = TOKEN_PROGRAM)]
    pub token_program: UncheckedAccount<'info>,
    /// CHECK: Associated Token program
    #[account(address = ASSOCIATED_TOKEN_PROGRAM)]
    pub associated_token_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
    /// CHECK: Streamflow program
    #[account(address = STREAMFLOW)]
    pub streamflow_program: UncheckedAccount<'info>,
}

impl<'info> AcceptLockBid<'info> {
    fn transfer_recipient(&self) -> Result<()> {
        let ix = Instruction {
            program_id: STREAMFLOW,
            accounts: vec![
                AccountMeta::new(self.seller.key(), true),
                AccountMeta::new(self.bidder.key(), false),
                AccountMeta::new(self.bidder_tokens.key(), false),
                AccountMeta::new(self.contract.key(), false),
                AccountMeta::new_readonly(self.mint.key(), false),
                AccountMeta::new_readonly(self.rent.key(), false),
                AccountMeta::new_readonly(self.token_program.key(), false),
                AccountMeta::new_readonly(self.associated_token_program.key(), false),
                AccountMeta::new_readonly(self.system_program.key(), false),
            ],
            data: [&TRANSFER_RECIPIENT[..], &[0u8; 10]].concat(),
        };
        invoke(
            &ix,
            &[
                self.seller.to_account_info(),
                self.bidder.to_account_info(),
                self.bidder_tokens.to_account_info(),
                self.contract.to_account_info(),
                self.mint.to_account_info(),
                self.rent.to_account_info(),
                self.token_program.to_account_info(),
                self.associated_token_program.to_account_info(),
                self.system_program.to_account_info(),
                self.streamflow_program.to_account_info(),
            ],
        )?;
        Ok(())
    }
}

pub fn handle_accept_lock_bid(ctx: Context<AcceptLockBid>, min_amount: u64) -> Result<()> {
    let a = &ctx.accounts;
    require!(a.bid.matches(&a.listing), DevsaleError::StaleBid);
    require!(a.bid.amount >= min_amount, DevsaleError::BidBelowMinAmount);
    require_keys_neq!(a.bidder.key(), a.seller.key(), DevsaleError::SelfBid);
    streamflow::check_lock(&a.seller.key(), &a.contract, &a.mint)?;
    require!(streamflow::remaining(&a.contract)? >= a.bid.lock_remaining, DevsaleError::LockValueDropped);

    a.transfer_recipient()?;
    require_keys_eq!(streamflow::recipient(&a.contract)?, a.bidder.key(), DevsaleError::RecipientNotTransferred);

    let paid = payout::settle(&a.bid, &a.seller, &a.fee_recipient)?;
    emit_cpi!(Sold {
        listing: a.listing.key(),
        kind: KIND_LOCK,
        asset: a.contract.key(),
        seller: a.seller.key(),
        buyer: a.bidder.key(),
        price: paid.price,
        fee: paid.fee,
        share_bps: a.listing.share_bps,
    });
    Ok(())
}
