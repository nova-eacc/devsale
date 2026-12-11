use anchor_lang::prelude::*;

#[event]
pub struct Listed {
    pub listing: Pubkey,
    pub kind: u8,
    pub asset: Pubkey,
    pub seller: Pubkey,
    pub share_bps: u16,
}

#[event]
pub struct Delisted {
    pub listing: Pubkey,
}

#[event]
pub struct BidPlaced {
    pub listing: Pubkey,
    pub bidder: Pubkey,
    pub amount: u64,
}

#[event]
pub struct BidUpdated {
    pub listing: Pubkey,
    pub bidder: Pubkey,
    pub amount: u64,
}

#[event]
pub struct BidWithdrawn {
    pub listing: Pubkey,
    pub bidder: Pubkey,
    pub amount: u64,
}

#[event]
pub struct Sold {
    pub listing: Pubkey,
    pub kind: u8,
    pub asset: Pubkey,
    pub seller: Pubkey,
    pub buyer: Pubkey,
    pub price: u64,
    pub fee: u64,
    pub share_bps: u16,
}
