import { PublicKey } from '@solana/web3.js';

export const PUMP = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P');
export const PUMP_AMM = new PublicKey('pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA');
export const PUMP_FEES = new PublicKey('pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ');
export const STREAMFLOW = new PublicKey('strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m');
export const TOKEN = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
export const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
export const WSOL = new PublicKey('So11111111111111111111111111111111111111112');
export const SYSTEM = new PublicKey('11111111111111111111111111111111');
export const COMPUTE_BUDGET = new PublicKey('ComputeBudget111111111111111111111111111111');

const pda = (seeds: (Buffer | Uint8Array)[], program: PublicKey) => PublicKey.findProgramAddressSync(seeds, program)[0];
const s = (x: string) => Buffer.from(x);

export const pumpGlobal = pda([s('global')], PUMP);
export const pumpEventAuthority = pda([s('__event_authority')], PUMP);
export const ammEventAuthority = pda([s('__event_authority')], PUMP_AMM);
export const feesEventAuthority = pda([s('__event_authority')], PUMP_FEES);

export const bondingCurve = (mint: PublicKey) => pda([s('bonding-curve'), mint.toBuffer()], PUMP);
export const sharingConfig = (mint: PublicKey) => pda([s('sharing-config'), mint.toBuffer()], PUMP_FEES);
export const creatorVault = (creator: PublicKey) => pda([s('creator-vault'), creator.toBuffer()], PUMP);
export const ammCreatorVaultAuthority = (creator: PublicKey) => pda([s('creator_vault'), creator.toBuffer()], PUMP_AMM);
export const ata = (owner: PublicKey, mint: PublicKey, tokenProgram: PublicKey = TOKEN) =>
  pda([owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()], ATA_PROGRAM);

const poolAuthority = (mint: PublicKey) => pda([s('pool-authority'), mint.toBuffer()], PUMP);

/** The canonical PumpSwap pool of a graduated pump coin (index 0, quote WSOL). */
export const canonicalPool = (mint: PublicKey) =>
  pda([s('pool'), Buffer.from([0, 0]), poolAuthority(mint).toBuffer(), mint.toBuffer(), WSOL.toBuffer()], PUMP_AMM);
