import { mkdirSync, writeFileSync } from 'node:fs';
import { FIXTURE_ACCOUNTS } from './pump.ts';

const RPC = process.env.SOLANA_RPC_URL ?? 'https://api.mainnet-beta.solana.com';
const names = Object.keys(FIXTURE_ACCOUNTS);
const keys = names.map((n) => FIXTURE_ACCOUNTS[n]!.toBase58());

const res = await fetch(RPC, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'getMultipleAccounts',
    params: [keys, { encoding: 'base64', commitment: 'finalized' }],
  }),
});
const body = (await res.json()) as {
  result: { context: { slot: number }; value: ({ lamports: number; owner: string; executable: boolean; data: [string, string] } | null)[] };
};
const out: Record<string, unknown> = {
  fetchedAt: new Date().toISOString(),
  slot: body.result.context.slot,
  accounts: {},
};
body.result.value.forEach((v, i) => {
  const name = names[i]!;
  if (!v) {
    console.log(`${name} ${keys[i]} MISSING`);
    return;
  }
  (out.accounts as Record<string, unknown>)[name] = {
    address: keys[i],
    lamports: v.lamports,
    owner: v.owner,
    executable: v.executable,
    data: v.data[0],
  };
  console.log(`${name} ${keys[i]} owner=${v.owner} len=${Buffer.from(v.data[0], 'base64').length}`);
});
mkdirSync('fixtures', { recursive: true });
writeFileSync('fixtures/accounts.json', JSON.stringify(out, null, 2));
console.log('slot', out.slot);
