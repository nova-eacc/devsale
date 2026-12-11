import { PublicKey } from '@solana/web3.js';

export const STREAMFLOW = new PublicKey('strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m');
export const STREAMFLOW_TREASURY = new PublicKey('5SEpbdjFK5FxwTvfsGMXVQTD2v4M2c5tyRTxhdsPkgDw');
export const STREAMFLOW_WITHDRAWOR = new PublicKey('wdrwhnCv4pzW8beKsbPa4S2UDZrXenjg16KJdKSpb5u');
export const STREAMFLOW_FEE_ORACLE = new PublicKey('B743wFVk2pCYhV91cn287e1xY7f1vt4gdY48hhNiuQmT');
export const STREAMFLOW_PARTNER_ORACLE = new PublicKey('pardpVtPjC8nLj1Dwncew62mUzfChdCX1EaoZe8oCAa');

export const STREAMFLOW_FIXTURE_ACCOUNTS: Record<string, PublicKey> = {
  treasury: STREAMFLOW_TREASURY,
  withdrawor: STREAMFLOW_WITHDRAWOR,
  feeOracle: STREAMFLOW_FEE_ORACLE,
  sampleContractAllFlagsZero: new PublicKey('noHMGyzpx2a8A4St4A6Sk3BYJfAJYE1d1FBuQX833Wm'),
};

export const escrowTokens = (metadata: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from('strm'), metadata.toBuffer()], STREAMFLOW)[0];

export const CONTRACT_FIELDS: [string, number][] = [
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
  for (const [name, size] of CONTRACT_FIELDS) {
    OFFSET[name] = o;
    o += size;
  }
  OFFSET.__end = o;
}

export function decodeContract(d: Buffer) {
  const key = (n: string) => new PublicKey(d.subarray(OFFSET[n]!, OFFSET[n]! + 32));
  const u64 = (n: string) => d.readBigUInt64LE(OFFSET[n]!);
  const u8 = (n: string) => d[OFFSET[n]!]!;
  return {
    sender: key('sender'),
    recipient: key('recipient'),
    recipientTokens: key('recipient_tokens'),
    senderTokens: key('sender_tokens'),
    mint: key('mint'),
    escrowTokens: key('escrow_tokens'),
    treasury: key('streamflow_treasury'),
    treasuryTokens: key('streamflow_treasury_tokens'),
    partner: key('partner'),
    partnerTokens: key('partner_tokens'),
    withdrawn: u64('withdrawn_amount'),
    canceledAt: u64('canceled_at'),
    endTime: u64('end_time'),
    start: u64('start_time'),
    deposited: u64('net_amount_deposited'),
    cliff: u64('cliff'),
    cliffAmount: u64('cliff_amount'),
    streamflowFeeTotal: u64('streamflow_fee_total'),
    partnerFeeTotal: u64('partner_fee_total'),
    cancelableBySender: u8('cancelable_by_sender'),
    cancelableByRecipient: u8('cancelable_by_recipient'),
    transferableBySender: u8('transferable_by_sender'),
    transferableByRecipient: u8('transferable_by_recipient'),
    closed: u8('closed'),
  };
}
