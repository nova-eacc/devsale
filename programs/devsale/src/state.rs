use anchor_lang::prelude::*;

use crate::error::DevsaleError;

#[account]
#[derive(InitSpace)]
pub struct Listing {
    pub kind: u8,
    pub seller: Pubkey,
    pub asset: Pubkey,
    pub share_bps: u16,
    pub nonce: u64,
    pub created_at: i64,
    pub bump: u8,
}

/// Per-asset listing counter. It outlives every listing of the asset, so a relisted
/// asset always gets a fresh `Listing.nonce`, even within one transaction.
#[account]
#[derive(InitSpace)]
pub struct ListingCounter {
    pub count: u64,
    pub bump: u8,
}

impl ListingCounter {
    pub fn next(&mut self, bump: u8) -> Result<u64> {
        self.count = self.count.checked_add(1).ok_or(DevsaleError::Overflow)?;
        self.bump = bump;
        Ok(self.count)
    }
}

#[account]
#[derive(InitSpace)]
pub struct Bid {
    pub listing: Pubkey,
    pub bidder: Pubkey,
    pub amount: u64,
    pub listing_nonce: u64,
    pub share_bps: u16,
    /// Tokens left in the lock (deposited minus withdrawn) when the bid was placed or
    /// last updated; 0 for fee listings.
    pub lock_remaining: u64,
    pub created_at: i64,
    pub updated_at: i64,
    pub bump: u8,
}

impl Bid {
    pub fn matches(&self, listing: &Listing) -> bool {
        self.listing_nonce == listing.nonce && self.share_bps == listing.share_bps
    }
}
