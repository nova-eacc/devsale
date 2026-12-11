use anchor_lang::prelude::*;

use crate::{error::DevsaleError, pump::TOKEN_PROGRAM};

pub const STREAMFLOW: Pubkey = pubkey!("strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m");
pub const TRANSFER_RECIPIENT: [u8; 8] = [0xeb, 0xf6, 0xe0, 0x40, 0x69, 0xa6, 0x14, 0x8a];

const CONTRACT_LEN: usize = 1104;
const WITHDRAWN_AMOUNT: usize = 17;
const RECIPIENT: usize = 113;
const MINT: usize = 177;
const NET_AMOUNT_DEPOSITED: usize = 417;
const CANCELABLE_BY_SENDER: usize = 457;
const AUTOMATIC_WITHDRAWAL: usize = 459;
const TRANSFERABLE_BY_SENDER: usize = 460;
const TRANSFERABLE_BY_RECIPIENT: usize = 461;
const PAUSABLE: usize = 539;
const CAN_UPDATE_RATE: usize = 540;
const IS_PDA: usize = 545;
const CLOSED: usize = 671;

fn contract_data<'a>(contract: &'a AccountInfo) -> Result<std::cell::Ref<'a, &'a mut [u8]>> {
    require_keys_eq!(*contract.owner, STREAMFLOW, DevsaleError::InvalidLock);
    let d = contract.try_borrow_data()?;
    require!(d.len() == CONTRACT_LEN, DevsaleError::InvalidLock);
    Ok(d)
}

fn key_at(d: &[u8], offset: usize) -> Pubkey {
    Pubkey::new_from_array(d[offset..offset + 32].try_into().unwrap())
}

fn u64_at(d: &[u8], offset: usize) -> u64 {
    u64::from_le_bytes(d[offset..offset + 8].try_into().unwrap())
}

/// Tokens still in the lock: deposited minus withdrawn, vested or not.
pub fn remaining(contract: &AccountInfo) -> Result<u64> {
    let d = contract_data(contract)?;
    u64_at(&d, NET_AMOUNT_DEPOSITED)
        .checked_sub(u64_at(&d, WITHDRAWN_AMOUNT))
        .ok_or_else(|| error!(DevsaleError::InvalidLock))
}

pub fn recipient(contract: &AccountInfo) -> Result<Pubkey> {
    Ok(key_at(&contract_data(contract)?, RECIPIENT))
}

pub fn check_lock(seller: &Pubkey, contract: &AccountInfo, mint: &AccountInfo) -> Result<()> {
    let d = contract_data(contract)?;
    require_keys_eq!(key_at(&d, RECIPIENT), *seller, DevsaleError::NotRecipient);
    require!(d[CLOSED] == 0, DevsaleError::LockClosed);
    require!(d[TRANSFERABLE_BY_RECIPIENT] == 1, DevsaleError::LockNotTransferable);
    require!(d[CANCELABLE_BY_SENDER] == 0, DevsaleError::LockCancelableBySender);
    require!(d[TRANSFERABLE_BY_SENDER] == 0, DevsaleError::LockTransferableBySender);
    require!(d[AUTOMATIC_WITHDRAWAL] == 0, DevsaleError::LockAutoWithdraw);
    require!(d[PAUSABLE] == 0, DevsaleError::LockPausable);
    require!(d[CAN_UPDATE_RATE] == 0, DevsaleError::LockRateUpdatable);
    require!(d[IS_PDA] == 0, DevsaleError::LockIsPda);
    require_keys_eq!(key_at(&d, MINT), mint.key(), DevsaleError::InvalidLock);
    require_keys_eq!(*mint.owner, TOKEN_PROGRAM, DevsaleError::LockMintNotClassic);
    Ok(())
}
