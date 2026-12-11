import devsaleIdl from '../../../idl/devsale.json';
import { env } from '../env';

export type SendErrorKind = 'rejected' | 'expired' | 'insufficient' | 'program' | 'simulation' | 'timeout' | 'network' | 'wallet' | 'unknown';

export class SendError extends Error {
  constructor(
    public readonly kind: SendErrorKind,
    message: string,
    public readonly detail?: string,
  ) {
    super(message);
    this.name = 'SendError';
  }
}

const MESSAGES: Record<SendErrorKind, string> = {
  rejected: 'you rejected the request in your wallet. nothing was sent.',
  expired: 'the transaction expired before it landed. it was refreshed, tap again.',
  insufficient: 'not enough sol in your wallet for this and the network fee.',
  program: 'devsale refused this transaction.',
  simulation: 'the network would reject this transaction.',
  timeout: 'we could not confirm the transaction in time. check your wallet before you try again.',
  network: 'the network did not answer. try again in a moment.',
  wallet: 'your wallet could not send this. try another wallet or reconnect.',
  unknown: 'something went wrong. nothing was sent.',
};

const text = (e: unknown): string => {
  if (e == null) return '';
  if (typeof e === 'string') return e;
  if (e instanceof Error) return e.message + (e.cause ? ' ' + text(e.cause) : '');
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
};

/** What each devsale program error means to the person who tapped, by the IDL error name. */
export const PROGRAM_ERROR_TEXT: Record<string, string> = {
  InvalidShare: 'pick a share from 1% to 100%.',
  BidTooLow: 'the minimum bid is 0.01 sol.',
  BidBelowMinAmount: 'the bid changed before you accepted it. refresh and check it again.',
  StaleBid: 'this bid was placed on earlier terms of the listing. it can only be withdrawn.',
  WrongListingKind: 'this listing changed. refresh the page.',
  SelfBid: 'you cannot bid on your own listing.',
  InvalidMint: 'this is not a pump.fun coin.',
  InvalidBondingCurve: 'this is not a pump.fun coin.',
  HolderRewardCoin: 'holder-reward coins cannot split their creator fees, so they cannot be listed.',
  NotCreator: "this wallet is not the coin's creator.",
  InvalidSharingConfig: "the coin's fee settings could not be read.",
  NotSharingAdmin: "another wallet controls this coin's fee split.",
  SharingAdminRevoked: 'the fee split is already set for good, so this right was already sold.',
  InvalidPool: "the coin's pumpswap pool could not be found.",
  PoolCreatorMismatch: "the coin's pumpswap pool pays its creator fee to another wallet.",
  SharesNotWritten: 'pump.fun did not record the new fee split. nothing was sold.',
  InvalidLock: 'this is not a streamflow lock.',
  NotRecipient: "this wallet is not the lock's recipient.",
  LockClosed: 'the lock is closed.',
  LockNotTransferable: 'the recipient cannot transfer this lock.',
  LockCancelableBySender: 'the sender can cancel this lock.',
  LockTransferableBySender: 'the sender can transfer this lock.',
  LockPausable: 'the sender can pause this lock.',
  LockRateUpdatable: 'the sender can change the unlock rate.',
  LockIsPda: 'this kind of streamflow lock is not supported.',
  LockMintNotClassic: 'token-2022 locks are not supported.',
  RecipientNotTransferred: 'streamflow did not move the lock to the buyer. nothing was sold.',
  Overflow: 'the amount is too large.',
  CashbackCoin: 'cashback coins pay their creator fee to traders, so they cannot be listed.',
  NonSolQuote: 'only coins that trade against sol can be listed.',
  CreatorFeeEditable: "this coin's creator fee rate can still change, so it cannot be listed.",
  SharingConfigNotActive: "pump.fun has paused this coin's fee sharing. try again later.",
  LockAutoWithdraw: 'locks that withdraw automatically cannot be listed.',
  LockContractMissing: 'the lock is missing from the transaction. refresh and try again.',
  LockBelowMinRemaining: 'the lock holds fewer tokens than the page showed. refresh and check it again.',
  LockValueDropped: 'the lock holds fewer tokens than when this bid was placed, so it cannot be accepted. the bidder can update or withdraw it.',
};

const ANCHOR_TEXT: Record<number, string> = {
  3012: 'this listing or bid no longer exists. refresh the page.',
};

const errorNames = new Map((devsaleIdl as { errors: { code: number; name: string }[] }).errors.map((x) => [x.code, x.name]));

/**
 * The devsale error behind a failure, if devsale itself raised it. With logs, the first
 * `failed: custom program error` line is the innermost failing program, so an error code a CPI
 * target (pump, Streamflow) raised is never read as one of ours. Without logs (a failed status
 * after a clean simulation) the instruction error's custom code is all there is.
 */
export function programErrorText(raw: string, programId: string): string | null {
  const failed = /program (\w+) failed: custom program error: 0x([0-9a-f]+)/i.exec(raw);
  let code: number | null = null;
  if (failed) {
    if (failed[1] !== programId) return null;
    code = parseInt(failed[2]!, 16);
  } else {
    const custom = /"custom":\s*(\d+)/i.exec(raw);
    if (custom) code = Number(custom[1]);
  }
  if (code === null) return null;
  const name = errorNames.get(code);
  if (name) return PROGRAM_ERROR_TEXT[name] ?? null;
  return ANCHOR_TEXT[code] ?? null;
}

const programIdForErrors = env.programId ?? (devsaleIdl as { address: string }).address;

/** Maps anything a wallet, the RPC or a simulation can throw to one clear kind. */
export function classifyError(e: unknown): SendError {
  if (e instanceof SendError) return e;
  const raw = text(e);
  const program = programErrorText(raw, programIdForErrors);
  if (program) return new SendError('program', program, raw.slice(0, 400));
  if (/already in use/i.test(raw) && /allocate|create/i.test(raw)) return new SendError('program', 'you already have a bid on this listing. refresh the page.', raw.slice(0, 400));
  const t = raw.toLowerCase();
  const code = (e as { code?: number } | null)?.code;
  const name = (e as { name?: string } | null)?.name ?? '';
  let kind: SendErrorKind = 'unknown';
  if (code === 4001 || /user rejected|rejected the request|user declined|declined|cancel|denied|walletsigntransactionerror: user/.test(t) || /rejected/i.test(name)) kind = 'rejected';
  else if (/blockhash not found|block height exceeded|blockhash.*expired|expired/.test(t)) kind = 'expired';
  else if (/insufficient (lamports|funds)|insufficientfunds|custom program error: 0x1\b|attempt to debit an account but found no record|insufficient sol/.test(t)) kind = 'insufficient';
  else if (/timed out|timeout/.test(t)) kind = 'timeout';
  else if (/failed to fetch|networkerror|network request failed|429|too many requests|503|econn/.test(t)) kind = 'network';
  else if (/simulation|custom program error|instructionerror|0x[0-9a-f]+/.test(t)) kind = 'simulation';
  else if (/wallet|not connected|signtransaction|unsupported/.test(t)) kind = 'wallet';
  return new SendError(kind, MESSAGES[kind], text(e).slice(0, 400));
}
