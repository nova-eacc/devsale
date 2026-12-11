import { PublicKey } from '@solana/web3.js';
import type { IdlLike } from './coder';
import devsaleIdl from '../../../idl/devsale.json';
import { env } from '../env';

/** The program's published IDL (`idl/devsale.json`). Every instruction is encoded and its accounts resolved from it. */
export const idl = devsaleIdl as unknown as IdlLike & { address: string };

export const PROGRAM_ID = new PublicKey(env.programId ?? idl.address);

/** Set only when the deployed fee address differs from the IDL constant (for local validators). */
export const FEE_RECIPIENT_OVERRIDE = env.feeRecipient ? new PublicKey(env.feeRecipient) : undefined;

const pda = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];

export const listingPda = (asset: PublicKey) => pda([Buffer.from('listing'), asset.toBuffer()]);
export const bidPda = (listing: PublicKey, bidder: PublicKey) => pda([Buffer.from('bid'), listing.toBuffer(), bidder.toBuffer()]);
export const eventAuthorityPda = () => pda([Buffer.from('__event_authority')]);
