import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PublicKey } from '@solana/web3.js';
import { b58encode } from '../src/base58.js';
import { TokenBucket } from '../src/rate.js';
import { Rpc, type RpcAccount, type RpcTx } from '../src/rpc.js';
import {
  AMM_EVENTS,
  PUMP,
  PUMP_AMM,
  PUMP_EVENTS,
  PUMP_FEES,
  SYSTEM,
  WSOL,
  STREAMFLOW,
  ammFeeConfigAddress,
  bondingCurveAddress,
  canonicalPoolAddress,
  extractEvents,
  decodePool,
  pumpFeeConfigAddress,
  sharingConfigAddress,
} from '../src/programs.js';
import { CONTRACT_SIZE, RECIPIENT_OFFSET, decodeLock } from '../src/streamflow.js';
import { metadataAddress } from '../src/programs.js';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures');
mkdirSync(out, { recursive: true });

const rpc = new Rpc({ urls: [process.env.FIXTURE_RPC ?? 'https://api.mainnet-beta.solana.com'], bucket: new TokenBucket(2), retries: 12 });
const eventAuthority = (p: string) => PublicKey.findProgramAddressSync([Buffer.from('__event_authority')], new PublicKey(p))[0].toBase58();
const acct = (a: RpcAccount | null) => (a ? { lamports: a.lamports, owner: a.owner, data: a.data.toString('base64') } : null);
const save = (name: string, v: unknown) => writeFileSync(join(out, name), JSON.stringify(v, null, 1) + '\n');
const meta = { fetchedAt: new Date().toISOString(), slot: await rpc.getSlot('finalized') };

async function recentTxs(addr: string, want: (tx: RpcTx) => boolean, n: number): Promise<RpcTx[]> {
  const sigs = await rpc.getSignatures(addr, { limit: 120 });
  const found: RpcTx[] = [];
  for (const s of sigs) {
    if (s.err) continue;
    const tx = await rpc.getTransaction(s.signature);
    if (tx && want(tx)) found.push(tx);
    if (found.length >= n) break;
  }
  return found;
}

const solQuote = (q: unknown) => !q || q === SYSTEM || q === WSOL;
const hasFee = (tx: RpcTx, src: typeof PUMP_EVENTS, names: string[]) =>
  extractEvents(tx, [src]).some(
    (e) => names.includes(e.name) && solQuote(e.data.quote_mint) && (e.data.creator_fee ?? e.data.coin_creator_fee ?? 0n) > 0n,
  );

const curveTxs = await recentTxs(eventAuthority(PUMP), (t) => hasFee(t, PUMP_EVENTS, ['TradeEvent']), 4);
const ammTxs = await recentTxs(eventAuthority(PUMP_AMM), (t) => hasFee(t, AMM_EVENTS, ['BuyEvent', 'SellEvent']), 4);
save('txs.json', { ...meta, curve: curveTxs, amm: ammTxs });

const trade = extractEvents(curveTxs[0]!, [PUMP_EVENTS]).find((e) => solQuote(e.data.quote_mint))!.data;
const poolAddr = extractEvents(ammTxs[0]!, [AMM_EVENTS])[0]!.data.pool as string;
const poolAcc = await rpc.getAccount(poolAddr, 'finalized');
const pool = decodePool(poolAcc!.data)!;
const wanted: Record<string, string> = {
  curveMint: trade.mint,
  curve: bondingCurveAddress(trade.mint),
  curveSharing: sharingConfigAddress(trade.mint),
  gradMint: pool.baseMint,
  gradCurve: bondingCurveAddress(pool.baseMint),
  gradSharing: sharingConfigAddress(pool.baseMint),
  gradMetadata: metadataAddress(pool.baseMint),
  pool: poolAddr,
  canonicalPoolOfGrad: canonicalPoolAddress(pool.baseMint),
  poolBase: pool.poolBaseTokenAccount,
  poolQuote: pool.poolQuoteTokenAccount,
  pumpFeeConfig: pumpFeeConfigAddress,
  ammFeeConfig: ammFeeConfigAddress,
};
const keys = Object.values(wanted);
const accs = await rpc.getMultipleAccounts(keys, 'finalized');
save('accounts.json', { ...meta, wanted, accounts: Object.fromEntries(Object.keys(wanted).map((k, i) => [k, { address: wanted[k], ...acct(accs[i]!) }])) });

const mints = await rpc.getMultipleAccounts([trade.mint, pool.baseMint], 'finalized');
save('mints.json', { ...meta, accounts: { curveMint: { address: trade.mint, ...acct(mints[0]!) }, gradMint: { address: pool.baseMint, ...acct(mints[1]!) } } });

const flag = (offset: number, v: 0 | 1) => ({ memcmp: { offset, bytes: v ? '2' : '1' } });
const listable = await rpc.getProgramAccounts(
  STREAMFLOW,
  [{ dataSize: CONTRACT_SIZE }, flag(457, 0), flag(460, 0), flag(461, 1), flag(539, 0), flag(540, 0), flag(671, 0)],
  'finalized',
  { offset: 0, length: 0 },
);
const canceler = await rpc.getProgramAccounts(STREAMFLOW, [{ dataSize: CONTRACT_SIZE }, flag(457, 1), flag(461, 1), flag(671, 0)], 'finalized', { offset: 0, length: 0 });
console.log('listable-flag locks', listable.length, 'cancelable locks', canceler.length);
const lockKeys = [listable[0]?.pubkey, listable[Math.floor(listable.length / 2)]?.pubkey, canceler[0]?.pubkey].filter((x): x is string => !!x);
const lockAccs = await rpc.getMultipleAccounts(lockKeys, 'finalized');
const lockMints = lockAccs.map((a) => (a ? decodeLock(a.data)!.mint : '')).filter(Boolean);
const lockMintAccs = await rpc.getMultipleAccounts(lockMints, 'finalized');
save('locks.json', {
  ...meta,
  recipientOffset: RECIPIENT_OFFSET,
  contracts: lockKeys.map((k, i) => ({ address: k, ...acct(lockAccs[i]!) })),
  mints: lockMints.map((m, i) => ({ address: m, ...acct(lockMintAccs[i]!) })),
});

const SHARING_DISC = Buffer.from([216, 74, 9, 0, 56, 140, 93, 75]);
const sharingFilter = (revoked: 0 | 1) => [{ memcmp: { offset: 0, bytes: b58encode(SHARING_DISC) } }, flag(75, revoked)];
const open = await rpc.getProgramAccounts(PUMP_FEES, sharingFilter(0), 'finalized', { offset: 0, length: 0 });
const revoked = await rpc.getProgramAccounts(PUMP_FEES, sharingFilter(1), 'finalized', { offset: 0, length: 0 });
console.log('sharing configs open', open.length, 'revoked', revoked.length);
const sharingKeys = [open[0]?.pubkey, open[open.length - 1]?.pubkey, revoked[0]?.pubkey].filter((x): x is string => !!x);
const sharingAccs = await rpc.getMultipleAccounts(sharingKeys, 'finalized');
save('sharing.json', { ...meta, accounts: sharingKeys.map((k, i) => ({ address: k, ...acct(sharingAccs[i]!) })) });
console.log(JSON.stringify({ wanted, trade: { mint: trade.mint, creator: trade.creator } }, null, 1));
