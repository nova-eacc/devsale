import { toBase58 } from './base58.js';
import { TOKEN, TOKEN_2022 } from './programs.js';

export interface MintInfo {
  program: 'token' | 'token-2022' | 'other';
  supply: bigint;
  decimals: number;
  name: string | null;
  symbol: string | null;
  uri: string | null;
}

const str = (b: Buffer, o: number): [string, number] | null => {
  if (o + 4 > b.length) return null;
  const n = b.readUInt32LE(o);
  if (o + 4 + n > b.length) return null;
  return [b.subarray(o + 4, o + 4 + n).toString('utf8').replace(/\0+$/, '').trim(), o + 4 + n];
};

export function parseToken2022Metadata(data: Buffer): { name: string; symbol: string; uri: string } | null {
  if (data.length <= 166 || data[165] !== 1) return null;
  let o = 166;
  while (o + 4 <= data.length) {
    const type = data.readUInt16LE(o);
    const len = data.readUInt16LE(o + 2);
    if (type === 19 && o + 4 + len <= data.length) {
      let p = o + 4 + 64;
      const name = str(data, p);
      if (!name) return null;
      const symbol = str(data, name[1]);
      if (!symbol) return null;
      const uri = str(data, symbol[1]);
      if (!uri) return null;
      return { name: name[0], symbol: symbol[0], uri: uri[0] };
    }
    o += 4 + len;
  }
  return null;
}

export function parseMetaplexMetadata(data: Buffer): { name: string; symbol: string; uri: string } | null {
  if (data.length < 65 + 12) return null;
  const name = str(data, 65);
  if (!name) return null;
  const symbol = str(data, name[1]);
  if (!symbol) return null;
  const uri = str(data, symbol[1]);
  if (!uri) return null;
  return { name: name[0], symbol: symbol[0], uri: uri[0] };
}

export function parseMint(owner: string, data: Buffer, metaplex?: Buffer | null): MintInfo | null {
  if (data.length < 82) return null;
  const program = owner === TOKEN ? 'token' : owner === TOKEN_2022 ? 'token-2022' : 'other';
  const meta = (program === 'token-2022' ? parseToken2022Metadata(data) : null) ?? (metaplex ? parseMetaplexMetadata(metaplex) : null);
  return {
    program,
    supply: data.readBigUInt64LE(36),
    decimals: data[44]!,
    name: meta?.name ?? null,
    symbol: meta?.symbol ?? null,
    uri: meta?.uri ?? null,
  };
}

export const tokenAmount = (data: Buffer): bigint => (data.length >= 72 ? data.readBigUInt64LE(64) : 0n);
export const tokenOwner = (data: Buffer): string | null => (data.length >= 64 ? toBase58(data.subarray(32, 64)) : null);
