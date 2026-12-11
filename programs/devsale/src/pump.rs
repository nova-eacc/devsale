use anchor_lang::prelude::*;

use crate::error::DevsaleError;

pub const PUMP: Pubkey = pubkey!("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
pub const PUMP_AMM: Pubkey = pubkey!("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA");
pub const PUMP_FEES: Pubkey = pubkey!("pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ");
pub const PUMP_GLOBAL: Pubkey = pubkey!("4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf");
pub const PUMP_EVENT_AUTHORITY: Pubkey = pubkey!("Ce6TQqeHC9p8KetsN6JsjHK7UTZk7nasjjnr7XxXp9F1");
pub const AMM_EVENT_AUTHORITY: Pubkey = pubkey!("GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR");
pub const FEES_EVENT_AUTHORITY: Pubkey = pubkey!("D6QxXDt6hhcCpto4HiZKkN2YQ2iZRF5R7S3caCHpUsML");
pub const WSOL_MINT: Pubkey = pubkey!("So11111111111111111111111111111111111111112");
pub const TOKEN_PROGRAM: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const TOKEN_2022_PROGRAM: Pubkey = pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
pub const ASSOCIATED_TOKEN_PROGRAM: Pubkey = pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

pub const CREATE_FEE_SHARING_CONFIG: [u8; 8] = [195, 78, 86, 76, 111, 52, 251, 213];
pub const UPDATE_FEE_SHARES: [u8; 8] = [189, 13, 136, 99, 187, 164, 237, 35];

const BONDING_CURVE_DISCRIMINATOR: [u8; 8] = [23, 183, 248, 55, 96, 216, 172, 96];
const CURVE_COMPLETE: usize = 48;
const CURVE_CREATOR: usize = 49;
const CURVE_IS_CASHBACK_COIN: usize = 82;
const CURVE_QUOTE_MINT: usize = 83;
const CURVE_CAN_EDIT_CREATOR_FEE: usize = 123;
const CURVE_IS_HOLDER_REWARD: usize = 124;

const SHARING_CONFIG_DISCRIMINATOR: [u8; 8] = [216, 74, 9, 0, 56, 140, 93, 75];
const CONFIG_STATUS: usize = 10;
const CONFIG_STATUS_ACTIVE: u8 = 1;
const CONFIG_MINT: usize = 11;
const CONFIG_ADMIN: usize = 43;
const CONFIG_ADMIN_REVOKED: usize = 75;
const CONFIG_SHAREHOLDERS: usize = 76;
const SHAREHOLDER_LEN: usize = 34;

const POOL_DISCRIMINATOR: [u8; 8] = [241, 154, 109, 4, 17, 177, 109, 188];
const POOL_BASE_MINT: usize = 43;
const POOL_COIN_CREATOR: usize = 211;
const POOL_IS_CASHBACK_COIN: usize = 244;
const POOL_CAN_EDIT_CREATOR_FEE: usize = 269;

fn key_at(data: &[u8], offset: usize) -> Pubkey {
    Pubkey::new_from_array(data[offset..offset + 32].try_into().unwrap())
}

/// A flag byte past the end of an older, shorter account layout reads as false.
fn flag_at(data: &[u8], offset: usize) -> bool {
    data.get(offset).is_some_and(|b| *b != 0)
}

pub struct Curve {
    pub creator: Pubkey,
    pub complete: bool,
}

pub fn read_curve(curve: &AccountInfo) -> Result<Curve> {
    require_keys_eq!(*curve.owner, PUMP, DevsaleError::InvalidBondingCurve);
    let d = curve.try_borrow_data()?;
    require!(
        d.len() >= CURVE_CREATOR + 32 && d[..8] == BONDING_CURVE_DISCRIMINATOR,
        DevsaleError::InvalidBondingCurve
    );
    require!(!flag_at(&d, CURVE_IS_HOLDER_REWARD), DevsaleError::HolderRewardCoin);
    require!(!flag_at(&d, CURVE_IS_CASHBACK_COIN), DevsaleError::CashbackCoin);
    require!(!flag_at(&d, CURVE_CAN_EDIT_CREATOR_FEE), DevsaleError::CreatorFeeEditable);
    if d.len() >= CURVE_QUOTE_MINT + 32 {
        let quote = key_at(&d, CURVE_QUOTE_MINT);
        require!(quote == Pubkey::default() || quote == WSOL_MINT, DevsaleError::NonSolQuote);
    }
    Ok(Curve { creator: key_at(&d, CURVE_CREATOR), complete: d[CURVE_COMPLETE] != 0 })
}

pub struct SharingConfig {
    pub active: bool,
    pub admin: Pubkey,
    pub admin_revoked: bool,
    pub shareholders: Vec<(Pubkey, u16)>,
}

pub fn read_sharing_config(config: &AccountInfo, mint: &Pubkey) -> Result<Option<SharingConfig>> {
    if *config.owner == System::id() && config.data_is_empty() {
        return Ok(None);
    }
    require_keys_eq!(*config.owner, PUMP_FEES, DevsaleError::InvalidSharingConfig);
    let d = config.try_borrow_data()?;
    require!(
        d.len() >= CONFIG_SHAREHOLDERS + 4 && d[..8] == SHARING_CONFIG_DISCRIMINATOR,
        DevsaleError::InvalidSharingConfig
    );
    require_keys_eq!(key_at(&d, CONFIG_MINT), *mint, DevsaleError::InvalidSharingConfig);
    let count = u32::from_le_bytes(d[CONFIG_SHAREHOLDERS..CONFIG_SHAREHOLDERS + 4].try_into().unwrap()) as usize;
    let start = CONFIG_SHAREHOLDERS + 4;
    let end = count
        .checked_mul(SHAREHOLDER_LEN)
        .and_then(|n| n.checked_add(start))
        .ok_or(DevsaleError::InvalidSharingConfig)?;
    require!(d.len() >= end, DevsaleError::InvalidSharingConfig);
    let shareholders = d[start..end]
        .as_chunks::<SHAREHOLDER_LEN>()
        .0
        .iter()
        .map(|c| (key_at(c, 0), u16::from_le_bytes([c[32], c[33]])))
        .collect();
    Ok(Some(SharingConfig {
        active: d[CONFIG_STATUS] == CONFIG_STATUS_ACTIVE,
        admin: key_at(&d, CONFIG_ADMIN),
        admin_revoked: d[CONFIG_ADMIN_REVOKED] != 0,
        shareholders,
    }))
}

pub fn canonical_pool(mint: &Pubkey) -> Pubkey {
    let (authority, _) = Pubkey::find_program_address(&[b"pool-authority", mint.as_ref()], &PUMP);
    let (pool, _) = Pubkey::find_program_address(
        &[b"pool", &[0, 0], authority.as_ref(), mint.as_ref(), WSOL_MINT.as_ref()],
        &PUMP_AMM,
    );
    pool
}

/// Reads the canonical pool's coin creator, refusing a pool whose own flags make the
/// creator fee go to traders or let its rate change.
pub fn read_pool_coin_creator(pool: &AccountInfo, mint: &Pubkey) -> Result<Pubkey> {
    require_keys_eq!(pool.key(), canonical_pool(mint), DevsaleError::InvalidPool);
    require_keys_eq!(*pool.owner, PUMP_AMM, DevsaleError::InvalidPool);
    let d = pool.try_borrow_data()?;
    require!(
        d.len() >= POOL_COIN_CREATOR + 32 && d[..8] == POOL_DISCRIMINATOR,
        DevsaleError::InvalidPool
    );
    require_keys_eq!(key_at(&d, POOL_BASE_MINT), *mint, DevsaleError::InvalidPool);
    require!(!flag_at(&d, POOL_IS_CASHBACK_COIN), DevsaleError::CashbackCoin);
    require!(!flag_at(&d, POOL_CAN_EDIT_CREATOR_FEE), DevsaleError::CreatorFeeEditable);
    Ok(key_at(&d, POOL_COIN_CREATOR))
}

pub struct FeeRight {
    pub config_exists: bool,
    pub graduated: bool,
}

pub fn check_fee_right(
    seller: &Pubkey,
    mint: &AccountInfo,
    curve: &AccountInfo,
    config: &AccountInfo,
    pool: &AccountInfo,
) -> Result<FeeRight> {
    require!(
        *mint.owner == TOKEN_PROGRAM || *mint.owner == TOKEN_2022_PROGRAM,
        DevsaleError::InvalidMint
    );
    let curve = read_curve(curve)?;
    let sharing_config = read_sharing_config(config, mint.key)?;
    let config_exists = sharing_config.is_some();
    let fee_creator = match sharing_config {
        None => {
            require_keys_eq!(curve.creator, *seller, DevsaleError::NotCreator);
            *seller
        }
        Some(c) => {
            require!(c.active, DevsaleError::SharingConfigNotActive);
            require!(!c.admin_revoked, DevsaleError::SharingAdminRevoked);
            require_keys_eq!(c.admin, *seller, DevsaleError::NotSharingAdmin);
            require_keys_eq!(curve.creator, config.key(), DevsaleError::NotCreator);
            config.key()
        }
    };
    if curve.complete {
        require_keys_eq!(
            read_pool_coin_creator(pool, mint.key)?,
            fee_creator,
            DevsaleError::PoolCreatorMismatch
        );
    }
    Ok(FeeRight { config_exists, graduated: curve.complete })
}
