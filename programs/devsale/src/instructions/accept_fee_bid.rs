use anchor_lang::{
    prelude::*,
    solana_program::{instruction::Instruction, program::invoke},
};

use crate::{
    constants::*,
    error::DevsaleError,
    events::Sold,
    payout,
    pump::{self, *},
    state::{Bid, Listing},
};

#[event_cpi]
#[derive(Accounts)]
pub struct AcceptFeeBid<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
    /// CHECK: the bid's owner; receives the fee share and the bid's rent
    #[account(mut)]
    pub bidder: UncheckedAccount<'info>,
    #[account(
        mut,
        close = seller,
        has_one = seller,
        seeds = [LISTING_SEED, mint.key().as_ref()],
        bump = listing.bump,
        constraint = listing.kind == KIND_FEE @ DevsaleError::WrongListingKind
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
    /// CHECK: the listed coin; seeds the listing, curve and config PDAs
    pub mint: UncheckedAccount<'info>,
    /// CHECK: pump BondingCurve PDA; checked in pump::check_fee_right
    #[account(mut, seeds = [b"bonding-curve", mint.key().as_ref()], bump, seeds::program = PUMP)]
    pub bonding_curve: UncheckedAccount<'info>,
    /// CHECK: pump_fees SharingConfig PDA, may be uninitialized; checked in pump::check_fee_right
    #[account(mut, seeds = [b"sharing-config", mint.key().as_ref()], bump, seeds::program = PUMP_FEES)]
    pub sharing_config: UncheckedAccount<'info>,
    /// CHECK: canonical PumpSwap pool; checked for graduated coins
    #[account(mut)]
    pub pool: UncheckedAccount<'info>,
    /// CHECK: pump Global
    #[account(address = PUMP_GLOBAL)]
    pub pump_global: UncheckedAccount<'info>,
    /// CHECK: pump creator vault of the sharing config
    #[account(mut, seeds = [b"creator-vault", sharing_config.key().as_ref()], bump, seeds::program = PUMP)]
    pub pump_creator_vault: UncheckedAccount<'info>,
    /// CHECK: PumpSwap creator vault authority of the sharing config
    #[account(mut, seeds = [b"creator_vault", sharing_config.key().as_ref()], bump, seeds::program = PUMP_AMM)]
    pub coin_creator_vault_authority: UncheckedAccount<'info>,
    /// CHECK: WSOL ATA of the PumpSwap creator vault authority
    #[account(
        mut,
        seeds = [coin_creator_vault_authority.key().as_ref(), TOKEN_PROGRAM.as_ref(), WSOL_MINT.as_ref()],
        bump,
        seeds::program = ASSOCIATED_TOKEN_PROGRAM
    )]
    pub coin_creator_vault_ata: UncheckedAccount<'info>,
    /// CHECK: pump_fees event authority
    #[account(address = FEES_EVENT_AUTHORITY)]
    pub fees_event_authority: UncheckedAccount<'info>,
    /// CHECK: pump event authority
    #[account(address = PUMP_EVENT_AUTHORITY)]
    pub pump_event_authority: UncheckedAccount<'info>,
    /// CHECK: PumpSwap event authority
    #[account(address = AMM_EVENT_AUTHORITY)]
    pub amm_event_authority: UncheckedAccount<'info>,
    /// CHECK: pump_fees program
    #[account(address = PUMP_FEES)]
    pub pump_fees_program: UncheckedAccount<'info>,
    /// CHECK: pump program
    #[account(address = PUMP)]
    pub pump_program: UncheckedAccount<'info>,
    /// CHECK: PumpSwap program
    #[account(address = PUMP_AMM)]
    pub pump_amm_program: UncheckedAccount<'info>,
    /// CHECK: WSOL mint
    #[account(address = WSOL_MINT)]
    pub wsol_mint: UncheckedAccount<'info>,
    /// CHECK: SPL Token program
    #[account(address = TOKEN_PROGRAM)]
    pub token_program: UncheckedAccount<'info>,
    /// CHECK: Associated Token program
    #[account(address = ASSOCIATED_TOKEN_PROGRAM)]
    pub associated_token_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

fn meta(info: &AccountInfo, writable: bool) -> AccountMeta {
    AccountMeta { pubkey: info.key(), is_signer: false, is_writable: writable }
}

impl<'info> AcceptFeeBid<'info> {
    fn create_fee_sharing_config(&self, graduated: bool) -> Result<()> {
        let (pool, amm, amm_events) = if graduated {
            (meta(&self.pool, true), meta(&self.pump_amm_program, false), meta(&self.amm_event_authority, false))
        } else {
            let none = meta(&self.pump_fees_program, false);
            (none.clone(), none.clone(), none)
        };
        let ix = Instruction {
            program_id: PUMP_FEES,
            accounts: vec![
                meta(&self.fees_event_authority, false),
                meta(&self.pump_fees_program, false),
                AccountMeta::new(self.seller.key(), true),
                meta(&self.pump_global, false),
                meta(&self.mint, false),
                meta(&self.sharing_config, true),
                meta(&self.system_program, false),
                meta(&self.bonding_curve, true),
                meta(&self.pump_program, false),
                meta(&self.pump_event_authority, false),
                pool,
                amm,
                amm_events,
            ],
            data: CREATE_FEE_SHARING_CONFIG.to_vec(),
        };
        invoke(&ix, &self.cpi_infos(&[]))?;
        Ok(())
    }

    fn update_fee_shares(
        &self,
        shareholders: &[(Pubkey, u16)],
        graduated: bool,
        current: &[AccountInfo<'info>],
    ) -> Result<()> {
        let mut data = Vec::with_capacity(12 + shareholders.len() * 34);
        data.extend_from_slice(&UPDATE_FEE_SHARES);
        data.extend_from_slice(&(shareholders.len() as u32).to_le_bytes());
        for (address, bps) in shareholders {
            data.extend_from_slice(address.as_ref());
            data.extend_from_slice(&bps.to_le_bytes());
        }
        let mut accounts = vec![
            meta(&self.fees_event_authority, false),
            meta(&self.pump_fees_program, false),
            AccountMeta::new_readonly(self.seller.key(), true),
            meta(&self.pump_global, false),
            meta(&self.mint, false),
            meta(&self.sharing_config, true),
            meta(&self.bonding_curve, false),
            meta(&self.pump_creator_vault, true),
            meta(&self.system_program, false),
            meta(&self.pump_program, false),
            meta(&self.pump_event_authority, false),
            meta(&self.pump_amm_program, false),
            meta(&self.amm_event_authority, false),
            meta(&self.wsol_mint, false),
            meta(&self.token_program, false),
            meta(&self.associated_token_program, false),
            meta(&self.coin_creator_vault_authority, true),
            meta(&self.coin_creator_vault_ata, true),
        ];
        accounts.extend(current.iter().map(|a| meta(a, true)));
        if graduated {
            accounts.push(meta(&self.pool, true));
        }
        invoke(&Instruction { program_id: PUMP_FEES, accounts, data }, &self.cpi_infos(current))?;
        Ok(())
    }

    fn cpi_infos(&self, current: &[AccountInfo<'info>]) -> Vec<AccountInfo<'info>> {
        let mut infos = vec![
            self.seller.to_account_info(),
            self.mint.to_account_info(),
            self.bonding_curve.to_account_info(),
            self.sharing_config.to_account_info(),
            self.pool.to_account_info(),
            self.pump_global.to_account_info(),
            self.pump_creator_vault.to_account_info(),
            self.coin_creator_vault_authority.to_account_info(),
            self.coin_creator_vault_ata.to_account_info(),
            self.fees_event_authority.to_account_info(),
            self.pump_event_authority.to_account_info(),
            self.amm_event_authority.to_account_info(),
            self.pump_fees_program.to_account_info(),
            self.pump_program.to_account_info(),
            self.pump_amm_program.to_account_info(),
            self.wsol_mint.to_account_info(),
            self.token_program.to_account_info(),
            self.associated_token_program.to_account_info(),
            self.system_program.to_account_info(),
        ];
        infos.extend_from_slice(current);
        infos
    }

    fn check_shares_written(&self, expected: &[(Pubkey, u16)], graduated: bool) -> Result<()> {
        let config = pump::read_sharing_config(&self.sharing_config, self.mint.key)?
            .ok_or(DevsaleError::SharesNotWritten)?;
        require!(config.admin_revoked && config.shareholders == expected, DevsaleError::SharesNotWritten);
        let config_key = self.sharing_config.key();
        require_keys_eq!(pump::read_curve(&self.bonding_curve)?.creator, config_key, DevsaleError::SharesNotWritten);
        if graduated {
            require_keys_eq!(
                pump::read_pool_coin_creator(&self.pool, self.mint.key)?,
                config_key,
                DevsaleError::SharesNotWritten
            );
        }
        Ok(())
    }
}

pub fn handle_accept_fee_bid<'info>(ctx: Context<'info, AcceptFeeBid<'info>>, min_amount: u64) -> Result<()> {
    let a = &ctx.accounts;
    require!(a.bid.matches(&a.listing), DevsaleError::StaleBid);
    require!(a.bid.amount >= min_amount, DevsaleError::BidBelowMinAmount);
    require_keys_neq!(a.bidder.key(), a.seller.key(), DevsaleError::SelfBid);
    let right = pump::check_fee_right(&a.seller.key(), &a.mint, &a.bonding_curve, &a.sharing_config, &a.pool)?;

    let share_bps = a.listing.share_bps;
    let mut shareholders = vec![(a.bidder.key(), share_bps)];
    if share_bps < MAX_SHARE_BPS {
        shareholders.push((a.seller.key(), MAX_SHARE_BPS - share_bps));
    }

    if !right.config_exists {
        a.create_fee_sharing_config(right.graduated)?;
    }
    a.update_fee_shares(&shareholders, right.graduated, ctx.remaining_accounts)?;
    a.check_shares_written(&shareholders, right.graduated)?;

    let paid = payout::settle(&a.bid, &a.seller, &a.fee_recipient)?;
    emit_cpi!(Sold {
        listing: a.listing.key(),
        kind: KIND_FEE,
        asset: a.mint.key(),
        seller: a.seller.key(),
        buyer: a.bidder.key(),
        price: paid.price,
        fee: paid.fee,
        share_bps,
    });
    Ok(())
}
