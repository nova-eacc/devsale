import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RpcAccount, RpcTx } from '../src/rpc.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
export const fixture = <T = any>(name: string): T => JSON.parse(readFileSync(join(dir, name), 'utf8')) as T;

interface RawAccount {
  address: string;
  lamports: number;
  owner: string;
  data: string;
}

export const rawAccount = (a: RawAccount): RpcAccount => ({ lamports: a.lamports, owner: a.owner, executable: false, data: Buffer.from(a.data, 'base64') });

export const accountFixture = (name: string, key: string): RpcAccount | null => {
  const a = fixture(name).accounts[key] as RawAccount | undefined;
  return a && a.data ? rawAccount(a) : null;
};

export const txFixtures = () => fixture<{ curve: RpcTx[]; amm: RpcTx[] }>('txs.json');
