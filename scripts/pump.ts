import { PublicKey } from '@solana/web3.js';

export const PUMP = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P');
export const PUMP_AMM = new PublicKey('pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA');
export const PUMP_FEES = new PublicKey('pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ');
export const MAYHEM = new PublicKey('MAyhSmzXzV1pTf7LsNkrNwkWKTo4ougAJ1PPg47MD4e');
export const TOKEN = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
export const TOKEN_2022 = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
export const ATA = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
export const WSOL = new PublicKey('So11111111111111111111111111111111111111112');
export const SYSTEM = new PublicKey('11111111111111111111111111111111');

const pda = (seeds: (Buffer | Uint8Array)[], program: PublicKey) =>
  PublicKey.findProgramAddressSync(seeds, program)[0];
const s = (x: string) => Buffer.from(x);

export const pumpGlobal = pda([s('global')], PUMP);
export const pumpEventAuthority = pda([s('__event_authority')], PUMP);
export const ammEventAuthority = pda([s('__event_authority')], PUMP_AMM);
export const feesEventAuthority = pda([s('__event_authority')], PUMP_FEES);
export const mintAuthority = pda([s('mint-authority')], PUMP);
export const globalVolumeAccumulator = pda([s('global_volume_accumulator')], PUMP);
export const pumpFeeConfig = pda([s('fee_config'), PUMP.toBuffer()], PUMP_FEES);
export const ammFeeConfig = pda([s('fee_config'), PUMP_AMM.toBuffer()], PUMP_FEES);
export const feeProgramGlobal = pda([s('fee-program-global')], PUMP_FEES);
export const ammGlobalConfig = pda([s('global_config')], PUMP_AMM);
export const mayhemGlobalParams = pda([s('global-params')], MAYHEM);
export const mayhemSolVault = pda([s('sol-vault')], MAYHEM);

export const bondingCurve = (mint: PublicKey) => pda([s('bonding-curve'), mint.toBuffer()], PUMP);
export const sharingConfig = (mint: PublicKey) => pda([s('sharing-config'), mint.toBuffer()], PUMP_FEES);
export const creatorVault = (creator: PublicKey) => pda([s('creator-vault'), creator.toBuffer()], PUMP);
export const ammCreatorVaultAuthority = (creator: PublicKey) =>
  pda([s('creator_vault'), creator.toBuffer()], PUMP_AMM);
export const userVolumeAccumulator = (user: PublicKey) =>
  pda([s('user_volume_accumulator'), user.toBuffer()], PUMP);
export const mayhemState = (mint: PublicKey) => pda([s('mayhem-state'), mint.toBuffer()], MAYHEM);
export const ata = (owner: PublicKey, mint: PublicKey, tokenProgram: PublicKey) =>
  pda([owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()], ATA);

export const FIXTURE_ACCOUNTS: Record<string, PublicKey> = {
  pumpGlobal,
  pumpFeeConfig,
  ammFeeConfig,
  feeProgramGlobal,
  ammGlobalConfig,
  globalVolumeAccumulator,
  mayhemGlobalParams,
  mayhemSolVault,
  wsolMint: WSOL,
  ammGlobalVolumeAccumulator: PublicKey.findProgramAddressSync([Buffer.from('global_volume_accumulator')], PUMP_AMM)[0],
};
