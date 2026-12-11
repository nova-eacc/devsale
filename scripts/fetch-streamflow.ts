import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { PublicKey } from '@solana/web3.js';
import { STREAMFLOW, STREAMFLOW_FIXTURE_ACCOUNTS } from './streamflow.ts';

const RPC = process.env.SOLANA_RPC_URL ?? 'https://api.mainnet-beta.solana.com';

type Info = { lamports: number; owner: string; executable: boolean; data: [string, string] } | null;

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: unknown };
  if (!body.result) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  return body.result;
}

const program = await rpc<{ value: Info }>('getAccountInfo', [STREAMFLOW.toBase58(), { encoding: 'base64', commitment: 'finalized' }]);
const programData = new PublicKey(Buffer.from(program.value!.data[0], 'base64').subarray(4, 36));
const pd = await rpc<{ context: { slot: number }; value: Info }>('getAccountInfo', [
  programData.toBase58(),
  { encoding: 'base64', commitment: 'finalized' },
]);
const pdBytes = Buffer.from(pd.value!.data[0], 'base64');
const lastDeploySlot = pdBytes.readBigUInt64LE(4);
const upgradeAuthority = pdBytes[12] === 1 ? new PublicKey(pdBytes.subarray(13, 45)).toBase58() : null;
const elf = pdBytes.subarray(45);
let end = elf.length;
while (end > 0 && elf[end - 1] === 0) end -= 1;
mkdirSync('fixtures/programs', { recursive: true });
writeFileSync('fixtures/programs/streamflow.so', elf);
const sha = createHash('sha256').update(elf).digest('hex');
const shaTrimmed = createHash('sha256').update(elf.subarray(0, end)).digest('hex');

const names = Object.keys(STREAMFLOW_FIXTURE_ACCOUNTS);
const keys = names.map((n) => STREAMFLOW_FIXTURE_ACCOUNTS[n]!.toBase58());
const multi = await rpc<{ context: { slot: number }; value: Info[] }>('getMultipleAccounts', [
  keys,
  { encoding: 'base64', commitment: 'finalized' },
]);
const accounts: Record<string, unknown> = {};
multi.value.forEach((v, i) => {
  const name = names[i]!;
  if (!v) {
    console.log(`${name} ${keys[i]} MISSING`);
    return;
  }
  accounts[name] = { address: keys[i], lamports: v.lamports, owner: v.owner, executable: v.executable, data: v.data[0] };
  console.log(`${name} ${keys[i]} owner=${v.owner} len=${Buffer.from(v.data[0], 'base64').length}`);
});

const out = {
  fetchedAt: new Date().toISOString(),
  slot: multi.context.slot,
  program: {
    address: STREAMFLOW.toBase58(),
    programData: programData.toBase58(),
    programDataSlot: pd.context.slot,
    lastDeploySlot: Number(lastDeploySlot),
    upgradeAuthority,
    dumpBytes: elf.length,
    sha256: sha,
    trimmedBytes: end,
    sha256TrimmedTrailingZeros: shaTrimmed,
  },
  accounts,
};
writeFileSync('fixtures/streamflow.json', JSON.stringify(out, null, 2));
console.log(JSON.stringify(out.program), 'accounts slot', out.slot);
