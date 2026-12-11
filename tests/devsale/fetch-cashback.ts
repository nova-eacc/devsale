import { writeFileSync } from 'node:fs';
import { PublicKey } from '@solana/web3.js';
import { PUMP, TOKEN_2022, ata, bondingCurve, creatorVault } from '../../scripts/pump.ts';
import { bondingCurveV2 } from '../ix.ts';

const RPC = process.env.SOLANA_RPC_URL ?? 'https://api.mainnet-beta.solana.com';
const CURVE = new PublicKey(process.argv[2] ?? '113avRRrxzLmYqWKEfgnFQrcLv1Yu9xxcSME9pqL6JY');

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const body = (await res.json()) as { result: T; error?: unknown };
  if (body.error) throw new Error(JSON.stringify(body.error));
  return body.result;
}

type Raw = { lamports: number; owner: string; executable: boolean; data: [string, string] } | null;

const held = await rpc<{ value: { account: { data: { parsed: { info: { mint: string } } } } }[] }>('getTokenAccountsByOwner', [
  CURVE.toBase58(),
  { programId: TOKEN_2022.toBase58() },
  { encoding: 'jsonParsed' },
]);
const mint = new PublicKey(held.value[0]!.account.data.parsed.info.mint);
if (!bondingCurve(mint).equals(CURVE)) throw new Error('curve is not the PDA of the mint it holds');

const curveRaw = await rpc<{ value: Raw[] }>('getMultipleAccounts', [[CURVE.toBase58()], { encoding: 'base64' }]);
const curveData = Buffer.from(curveRaw.value[0]!.data[0], 'base64');
const creator = new PublicKey(curveData.subarray(49, 81));
if (curveData[82] !== 1) throw new Error('not a cashback coin');

const names: Record<string, PublicKey> = {
  mint,
  bondingCurve: CURVE,
  associatedBondingCurve: ata(CURVE, mint, TOKEN_2022),
  bondingCurveV2: bondingCurveV2(mint),
  creatorVault: creatorVault(creator),
};
const keys = Object.values(names).map((k) => k.toBase58());
const r = await rpc<{ context: { slot: number }; value: Raw[] }>('getMultipleAccounts', [keys, { encoding: 'base64', commitment: 'finalized' }]);
const accounts: Record<string, unknown> = {};
Object.keys(names).forEach((name, i) => {
  const v = r.value[i];
  if (!v) {
    console.log(`${name} ${keys[i]} MISSING`);
    return;
  }
  accounts[name] = { address: keys[i], lamports: v.lamports, owner: v.owner, executable: v.executable, data: v.data[0] };
  console.log(`${name} ${keys[i]} owner=${v.owner} len=${Buffer.from(v.data[0], 'base64').length}`);
});
if ((accounts.bondingCurve as { owner: string }).owner !== PUMP.toBase58()) throw new Error('curve is not owned by pump');
writeFileSync(
  'tests/devsale/cashback.json',
  JSON.stringify({ fetchedAt: new Date().toISOString(), slot: r.context.slot, creator: creator.toBase58(), accounts }, null, 2),
);
console.log('slot', r.context.slot);
