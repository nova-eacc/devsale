use solana_program::{
    account_info::AccountInfo,
    entrypoint,
    entrypoint::ProgramResult,
    instruction::{AccountMeta, Instruction},
    msg,
    program::{invoke, invoke_signed},
    program_error::ProgramError,
    pubkey::Pubkey,
};

entrypoint!(process);

pub const BID_SEED: &[u8] = b"bid";
pub const STREAMFLOW: Pubkey = solana_program::pubkey!("strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m");
const SYSTEM_PROGRAM: Pubkey = Pubkey::new_from_array([0u8; 32]);
const TRANSFER_RECIPIENT: [u8; 8] = [0xeb, 0xf6, 0xe0, 0x40, 0x69, 0xa6, 0x14, 0x8a];

const OFF_RECIPIENT: usize = 113;
const OFF_CANCELABLE_BY_SENDER: usize = 457;
const OFF_TRANSFERABLE_BY_SENDER: usize = 460;
const OFF_TRANSFERABLE_BY_RECIPIENT: usize = 461;
const OFF_CLOSED: usize = 671;
const CONTRACT_MIN_LEN: usize = 819;

const ERR_NOT_RECIPIENT: u32 = 1;
const ERR_NOT_TRANSFERABLE: u32 = 2;
const ERR_SENDER_CAN_CANCEL: u32 = 3;
const ERR_CLOSED: u32 = 4;
const ERR_PRICE: u32 = 5;
const ERR_RECIPIENT_UNCHANGED: u32 = 6;
const ERR_BAD_CONTRACT: u32 = 7;
const ERR_SENDER_CAN_TRANSFER: u32 = 8;

fn transfer_ix(from: &Pubkey, to: &Pubkey, lamports: u64) -> Instruction {
    let mut data = Vec::with_capacity(12);
    data.extend_from_slice(&2u32.to_le_bytes());
    data.extend_from_slice(&lamports.to_le_bytes());
    Instruction {
        program_id: SYSTEM_PROGRAM,
        accounts: vec![AccountMeta::new(*from, true), AccountMeta::new(*to, false)],
        data,
    }
}

fn recipient_of(contract: &AccountInfo) -> Result<Pubkey, ProgramError> {
    let d = contract.try_borrow_data()?;
    if d.len() < CONTRACT_MIN_LEN {
        return Err(ProgramError::Custom(ERR_BAD_CONTRACT));
    }
    Ok(Pubkey::new_from_array(d[OFF_RECIPIENT..OFF_RECIPIENT + 32].try_into().unwrap()))
}

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    match data.first() {
        Some(0) => bid(program_id, accounts, &data[1..]),
        Some(1) => accept(program_id, accounts, &data[1..]),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

fn bid(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [buyer, escrow, contract, system] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let amount = u64::from_le_bytes(data.get(..8).ok_or(ProgramError::InvalidInstructionData)?.try_into().unwrap());
    if !buyer.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if *contract.owner != STREAMFLOW {
        return Err(ProgramError::Custom(ERR_BAD_CONTRACT));
    }
    let (expected, _) = Pubkey::find_program_address(&[BID_SEED, contract.key.as_ref(), buyer.key.as_ref()], program_id);
    if *escrow.key != expected {
        return Err(ProgramError::InvalidSeeds);
    }
    invoke(&transfer_ix(buyer.key, escrow.key, amount), &[buyer.clone(), escrow.clone(), system.clone()])
}

fn accept(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [seller, buyer, escrow, fee, contract, buyer_tokens, mint, rent, token_program, ata_program, system, streamflow] =
        accounts
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if data.len() < 9 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let min_price = u64::from_le_bytes(data[..8].try_into().unwrap());
    let guard = data[8] == 1;

    if !seller.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if *streamflow.key != STREAMFLOW || *contract.owner != STREAMFLOW {
        return Err(ProgramError::Custom(ERR_BAD_CONTRACT));
    }
    let (expected, bump) =
        Pubkey::find_program_address(&[BID_SEED, contract.key.as_ref(), buyer.key.as_ref()], program_id);
    if *escrow.key != expected {
        return Err(ProgramError::InvalidSeeds);
    }

    if guard {
        let d = contract.try_borrow_data()?;
        if d.len() < CONTRACT_MIN_LEN {
            return Err(ProgramError::Custom(ERR_BAD_CONTRACT));
        }
        if d[OFF_RECIPIENT..OFF_RECIPIENT + 32] != seller.key.to_bytes() {
            return Err(ProgramError::Custom(ERR_NOT_RECIPIENT));
        }
        if d[OFF_TRANSFERABLE_BY_RECIPIENT] != 1 {
            return Err(ProgramError::Custom(ERR_NOT_TRANSFERABLE));
        }
        if d[OFF_CANCELABLE_BY_SENDER] != 0 {
            return Err(ProgramError::Custom(ERR_SENDER_CAN_CANCEL));
        }
        if d[OFF_TRANSFERABLE_BY_SENDER] != 0 {
            return Err(ProgramError::Custom(ERR_SENDER_CAN_TRANSFER));
        }
        if d[OFF_CLOSED] != 0 {
            return Err(ProgramError::Custom(ERR_CLOSED));
        }
    }

    let price = escrow.lamports();
    if price == 0 || price < min_price {
        return Err(ProgramError::Custom(ERR_PRICE));
    }

    let ix = Instruction {
        program_id: STREAMFLOW,
        accounts: vec![
            AccountMeta::new(*seller.key, true),
            AccountMeta::new(*buyer.key, false),
            AccountMeta::new(*buyer_tokens.key, false),
            AccountMeta::new(*contract.key, false),
            AccountMeta::new_readonly(*mint.key, false),
            AccountMeta::new_readonly(*rent.key, false),
            AccountMeta::new_readonly(*token_program.key, false),
            AccountMeta::new_readonly(*ata_program.key, false),
            AccountMeta::new_readonly(*system.key, false),
        ],
        data: [&TRANSFER_RECIPIENT[..], &[0u8; 10]].concat(),
    };
    invoke(
        &ix,
        &[
            seller.clone(),
            buyer.clone(),
            buyer_tokens.clone(),
            contract.clone(),
            mint.clone(),
            rent.clone(),
            token_program.clone(),
            ata_program.clone(),
            system.clone(),
            streamflow.clone(),
        ],
    )?;
    if recipient_of(contract)? != *buyer.key {
        return Err(ProgramError::Custom(ERR_RECIPIENT_UNCHANGED));
    }

    let fee_amount = price / 10;
    let seller_amount = price - fee_amount;
    let seeds: &[&[u8]] = &[BID_SEED, contract.key.as_ref(), buyer.key.as_ref(), &[bump]];
    invoke_signed(
        &transfer_ix(escrow.key, seller.key, seller_amount),
        &[escrow.clone(), seller.clone(), system.clone()],
        &[seeds],
    )?;
    invoke_signed(&transfer_ix(escrow.key, fee.key, fee_amount), &[escrow.clone(), fee.clone(), system.clone()], &[seeds])?;
    msg!("lock-sale: price={} seller={} fee={}", price, seller_amount, fee_amount);
    Ok(())
}
