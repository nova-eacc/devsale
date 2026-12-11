use anchor_lang::prelude::*;

#[error_code]
pub enum DevsaleError {
    #[msg("share_bps must be between 1 and 10000")]
    InvalidShare,
    #[msg("Bid amount is below the minimum bid")]
    BidTooLow,
    #[msg("Bid amount is below the seller's min_amount")]
    BidBelowMinAmount,
    #[msg("The bid was placed on different listing terms")]
    StaleBid,
    #[msg("The listing is of a different kind")]
    WrongListingKind,
    #[msg("A seller cannot bid on their own listing")]
    SelfBid,
    #[msg("Mint is not owned by a token program")]
    InvalidMint,
    #[msg("Bonding curve account is not a pump.fun BondingCurve")]
    InvalidBondingCurve,
    #[msg("Holder-reward coins cannot be listed")]
    HolderRewardCoin,
    #[msg("The seller is not the coin's creator")]
    NotCreator,
    #[msg("Sharing config account is not a pump_fees SharingConfig for this mint")]
    InvalidSharingConfig,
    #[msg("The seller is not the sharing config admin")]
    NotSharingAdmin,
    #[msg("The sharing config admin is revoked; the fee right was already sold")]
    SharingAdminRevoked,
    #[msg("Graduated coin has no canonical PumpSwap pool")]
    InvalidPool,
    #[msg("The pool's coin creator does not route fees to this right")]
    PoolCreatorMismatch,
    #[msg("Sharing config does not hold the expected shares after the update")]
    SharesNotWritten,
    #[msg("Account is not a Streamflow contract")]
    InvalidLock,
    #[msg("The seller is not the lock's recipient")]
    NotRecipient,
    #[msg("The lock is closed")]
    LockClosed,
    #[msg("The lock is not transferable by its recipient")]
    LockNotTransferable,
    #[msg("The lock's sender can cancel it")]
    LockCancelableBySender,
    #[msg("The lock's sender can transfer it")]
    LockTransferableBySender,
    #[msg("The lock is pausable")]
    LockPausable,
    #[msg("The lock's rate can be updated")]
    LockRateUpdatable,
    #[msg("PDA-metadata locks are not supported")]
    LockIsPda,
    #[msg("Lock mint must be a classic SPL token, not Token-2022")]
    LockMintNotClassic,
    #[msg("The lock's recipient did not change to the buyer")]
    RecipientNotTransferred,
    #[msg("Arithmetic overflow")]
    Overflow,
    #[msg("Cashback coins cannot be listed: their creator fee goes to traders")]
    CashbackCoin,
    #[msg("Only SOL-quoted coins can be listed")]
    NonSolQuote,
    #[msg("Coins whose creator fee rate can be edited cannot be listed")]
    CreatorFeeEditable,
    #[msg("The sharing config is not active")]
    SharingConfigNotActive,
    #[msg("The lock withdraws automatically")]
    LockAutoWithdraw,
    #[msg("A lock listing needs its Streamflow contract")]
    LockContractMissing,
    #[msg("The lock holds less than the bidder's min_lock_remaining")]
    LockBelowMinRemaining,
    #[msg("The lock holds less than when the bid was placed")]
    LockValueDropped,
}
