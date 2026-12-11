import { toBase58 } from './base58.js';
import { TOKEN, TOKEN_2022 } from './programs.js';

export const CONTRACT_SIZE = 1104;
export const RECIPIENT_OFFSET = 113;

const FIELDS: [string, number][] = [
  ['magic', 8], ['version', 1], ['created_at', 8], ['withdrawn_amount', 8], ['canceled_at', 8], ['end_time', 8],
  ['last_withdrawn_at', 8], ['sender', 32], ['sender_tokens', 32], ['recipient', 32], ['recipient_tokens', 32],
  ['mint', 32], ['escrow_tokens', 32], ['streamflow_treasury', 32], ['streamflow_treasury_tokens', 32],
  ['streamflow_fee_total', 8], ['streamflow_fee_withdrawn', 8], ['streamflow_fee_percent', 4], ['partner', 32],
  ['partner_tokens', 32], ['partner_fee_total', 8], ['partner_fee_withdrawn', 8], ['partner_fee_percent', 4],
  ['start_time', 8], ['net_amount_deposited', 8], ['period', 8], ['amount_per_period', 8], ['cliff', 8],
  ['cliff_amount', 8], ['cancelable_by_sender', 1], ['cancelable_by_recipient', 1], ['automatic_withdrawal', 1],
  ['transferable_by_sender', 1], ['transferable_by_recipient', 1], ['can_topup', 1], ['stream_name', 64],
  ['withdraw_frequency', 8], ['ghost', 4], ['pausable', 1], ['can_update_rate', 1], ['ghost2', 4], ['is_pda', 1],
  ['nonce', 4], ['create_params_padding', 121], ['closed', 1], ['current_pause_start', 8], ['pause_cumulative', 8],
  ['last_rate_change_time', 8], ['funds_unlocked_at_last_rate_change', 8], ['creation_fee', 4],
  ['creation_fee_claimed', 1], ['auto_claim_fee', 4], ['auto_claim_fee_claimed', 1], ['old_metadata', 32],
  ['payer', 32], ['bump', 1], ['fee_partner', 32], ['cancel_request_time', 8],
];

export const OFFSET: Record<string, number> = {};
{
  let o = 0;
  for (const [n, s] of FIELDS) {
    OFFSET[n] = o;
    o += s;
  }
}

export interface Lock {
  sender: string;
  recipient: string;
  mint: string;
  escrowTokens: string;
  deposited: bigint;
  withdrawn: bigint;
  canceledAt: bigint;
  start: number;
  end: number;
  cliff: number;
  cliffAmount: bigint;
  period: number;
  amountPerPeriod: bigint;
  name: string;
  cancelableBySender: boolean;
  transferableBySender: boolean;
  transferableByRecipient: boolean;
  automaticWithdrawal: boolean;
  pausable: boolean;
  canUpdateRate: boolean;
  isPda: boolean;
  closed: boolean;
}

export function decodeLock(d: Buffer): Lock | null {
  if (d.length !== CONTRACT_SIZE) return null;
  const key = (n: string) => toBase58(d.subarray(OFFSET[n]!, OFFSET[n]! + 32));
  const u64 = (n: string) => d.readBigUInt64LE(OFFSET[n]!);
  const num = (n: string) => Number(u64(n));
  const flag = (n: string) => d[OFFSET[n]!] === 1;
  return {
    sender: key('sender'),
    recipient: key('recipient'),
    mint: key('mint'),
    escrowTokens: key('escrow_tokens'),
    deposited: u64('net_amount_deposited'),
    withdrawn: u64('withdrawn_amount'),
    canceledAt: u64('canceled_at'),
    start: num('start_time'),
    end: num('end_time'),
    cliff: num('cliff'),
    cliffAmount: u64('cliff_amount'),
    period: num('period'),
    amountPerPeriod: u64('amount_per_period'),
    name: d.subarray(OFFSET.stream_name!, OFFSET.stream_name! + 64).toString('utf8').replace(/\0+$/, '').trim(),
    cancelableBySender: flag('cancelable_by_sender'),
    transferableBySender: flag('transferable_by_sender'),
    transferableByRecipient: flag('transferable_by_recipient'),
    automaticWithdrawal: flag('automatic_withdrawal'),
    pausable: flag('pausable'),
    canUpdateRate: flag('can_update_rate'),
    isPda: flag('is_pda'),
    closed: flag('closed'),
  };
}

export type LockReason =
  | 'listable'
  | 'closed'
  | 'canceled'
  | 'nothing_locked'
  | 'not_transferable'
  | 'sender_can_cancel'
  | 'sender_can_transfer'
  | 'auto_withdraw'
  | 'pausable'
  | 'rate_updatable'
  | 'pda_lock'
  | 'token_2022'
  | 'unknown_mint'
  | 'already_listed';

export const LOCK_REASON_TEXT: Record<LockReason, string> = {
  listable: 'ready to list',
  closed: 'the lock is closed',
  canceled: 'the lock was canceled',
  nothing_locked: 'nothing is left locked',
  not_transferable: 'the recipient cannot transfer this lock',
  sender_can_cancel: 'the sender can cancel this lock',
  sender_can_transfer: 'the sender can transfer this lock',
  auto_withdraw: 'the lock withdraws automatically',
  pausable: 'the sender can pause this lock',
  rate_updatable: 'the sender can change the unlock rate',
  pda_lock: 'this kind of streamflow lock is not supported',
  token_2022: 'Token-2022 tokens are not supported',
  unknown_mint: 'the token could not be read',
  already_listed: 'already listed on devsale',
};

export function lockReason(l: Lock, mintOwner: string | null, listedAssets: Set<string>, asset: string): LockReason {
  if (listedAssets.has(asset)) return 'already_listed';
  if (l.closed) return 'closed';
  if (l.canceledAt > 0n) return 'canceled';
  if (l.withdrawn >= l.deposited) return 'nothing_locked';
  if (!l.transferableByRecipient) return 'not_transferable';
  if (l.cancelableBySender) return 'sender_can_cancel';
  if (l.transferableBySender) return 'sender_can_transfer';
  if (l.automaticWithdrawal) return 'auto_withdraw';
  if (l.pausable) return 'pausable';
  if (l.canUpdateRate) return 'rate_updatable';
  if (l.isPda) return 'pda_lock';
  if (mintOwner === TOKEN_2022) return 'token_2022';
  if (mintOwner !== TOKEN) return 'unknown_mint';
  return 'listable';
}

export const lockRemaining = (l: Lock): bigint => (l.deposited > l.withdrawn ? l.deposited - l.withdrawn : 0n);
