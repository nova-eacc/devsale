use solana_program::{
    account_info::AccountInfo,
    entrypoint,
    entrypoint::ProgramResult,
    instruction::{AccountMeta, Instruction},
    program::{invoke, invoke_signed},
    program_error::ProgramError,
    pubkey::Pubkey,
};

entrypoint!(process);

pub const AUTH_SEED: &[u8] = b"fee-auth";
const UPDATE_FEE_SHARES: [u8; 8] = [189, 13, 136, 99, 187, 164, 237, 35];
const UPDATE_FEE_SHARES_V2: [u8; 8] = [111, 251, 49, 6, 78, 78, 106, 18];
const SYSTEM_PROGRAM: Pubkey = Pubkey::new_from_array([0u8; 32]);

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

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    if data.len() < 41 || accounts.len() < 5 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let tag = data[0];
    let lamports = u64::from_le_bytes(data[1..9].try_into().unwrap());
    let mint = Pubkey::new_from_array(data[9..41].try_into().unwrap());
    let rest = &data[41..];

    let buyer = &accounts[0];
    let seller = &accounts[1];
    let system = &accounts[2];
    let pda = &accounts[3];
    let target = &accounts[4];
    let cpi_accounts = &accounts[5..];

    let (expected, bump) = Pubkey::find_program_address(&[AUTH_SEED, mint.as_ref()], program_id);
    if *pda.key != expected {
        return Err(ProgramError::InvalidSeeds);
    }

    if lamports > 0 {
        if !buyer.is_signer {
            return Err(ProgramError::MissingRequiredSignature);
        }
        invoke(
            &transfer_ix(buyer.key, seller.key, lamports),
            &[buyer.clone(), seller.clone(), system.clone()],
        )?;
    }

    let cpi_data = match tag {
        0 => rest.to_vec(),
        1 => {
            let disc = match rest.first() {
                Some(1) => UPDATE_FEE_SHARES,
                Some(2) => UPDATE_FEE_SHARES_V2,
                _ => return Err(ProgramError::InvalidInstructionData),
            };
            let mut d = Vec::with_capacity(8 + 4 + 34);
            d.extend_from_slice(&disc);
            d.extend_from_slice(&1u32.to_le_bytes());
            d.extend_from_slice(buyer.key.as_ref());
            d.extend_from_slice(&10_000u16.to_le_bytes());
            d
        }
        2 => {
            if rest.len() < 35 {
                return Err(ProgramError::InvalidInstructionData);
            }
            let disc = match rest[0] {
                1 => UPDATE_FEE_SHARES,
                2 => UPDATE_FEE_SHARES_V2,
                _ => return Err(ProgramError::InvalidInstructionData),
            };
            let buyer_bps = u16::from_le_bytes([rest[1], rest[2]]);
            if buyer_bps == 0 || buyer_bps >= 10_000 {
                return Err(ProgramError::InvalidInstructionData);
            }
            let dev = &rest[3..35];
            let mut d = Vec::with_capacity(8 + 4 + 68);
            d.extend_from_slice(&disc);
            d.extend_from_slice(&2u32.to_le_bytes());
            d.extend_from_slice(buyer.key.as_ref());
            d.extend_from_slice(&buyer_bps.to_le_bytes());
            d.extend_from_slice(dev);
            d.extend_from_slice(&(10_000 - buyer_bps).to_le_bytes());
            d
        }
        _ => return Err(ProgramError::InvalidInstructionData),
    };

    let metas = cpi_accounts
        .iter()
        .map(|a| AccountMeta {
            pubkey: *a.key,
            is_signer: a.is_signer || a.key == pda.key,
            is_writable: a.is_writable,
        })
        .collect();
    let ix = Instruction { program_id: *target.key, accounts: metas, data: cpi_data };
    let mut infos: Vec<AccountInfo> = cpi_accounts.to_vec();
    infos.push(target.clone());
    invoke_signed(&ix, &infos, &[&[AUTH_SEED, mint.as_ref(), &[bump]]])
}
