import { PublicKey } from '@solana/web3.js';

/**
 * A small IDL-driven Borsh codec for instruction data. It covers the types devsale
 * instructions use and throws on anything else, so an IDL change cannot be encoded wrongly.
 */
export type IdlType = string | { option: IdlType } | { vec: IdlType } | { array: [IdlType, number] } | { defined: unknown };
export type IdlArg = { name: string; type: IdlType };
export type IdlSeed = { kind: 'const'; value: number[] } | { kind: 'account'; path: string; account?: string } | { kind: 'arg'; path: string };
export type IdlPda = { seeds: IdlSeed[]; program?: { kind: 'const'; value: number[] } | { kind: 'account'; path: string } };
export type IdlAccountDef = { name: string; writable?: boolean; signer?: boolean; optional?: boolean; address?: string; pda?: IdlPda; accounts?: IdlAccountDef[] };
export type IdlInstruction = { name: string; discriminator: number[]; args: IdlArg[]; accounts: IdlAccountDef[] };
export type IdlLike = { address?: string; instructions: IdlInstruction[] };

const INT_BYTES: Record<string, number> = { u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4, u64: 8, i64: 8, u128: 16, i128: 16 };

function writeInt(type: string, value: unknown): Uint8Array {
  const size = INT_BYTES[type];
  const signed = type.startsWith('i');
  let v = BigInt(value as bigint | number | string);
  const bits = BigInt(size * 8);
  const min = signed ? -(1n << (bits - 1n)) : 0n;
  const max = signed ? (1n << (bits - 1n)) - 1n : (1n << bits) - 1n;
  if (v < min || v > max) throw new RangeError(`${value} does not fit ${type}`);
  if (v < 0n) v += 1n << bits;
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function readInt(type: string, data: Uint8Array, at: number): bigint {
  const size = INT_BYTES[type];
  let v = 0n;
  for (let i = size - 1; i >= 0; i--) v = (v << 8n) | BigInt(data[at + i]);
  if (type.startsWith('i') && v >= 1n << BigInt(size * 8 - 1)) v -= 1n << BigInt(size * 8);
  return v;
}

const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

export function encodeValue(type: IdlType, value: unknown): Uint8Array {
  if (typeof type === 'string') {
    if (type in INT_BYTES) return writeInt(type, value);
    if (type === 'bool') return Uint8Array.of(value ? 1 : 0);
    if (type === 'pubkey') return (value instanceof PublicKey ? value : new PublicKey(value as string)).toBytes();
    if (type === 'string') {
      const b = new TextEncoder().encode(String(value));
      return concat([writeInt('u32', b.length), b]);
    }
  } else if ('option' in type) {
    return value == null ? Uint8Array.of(0) : concat([Uint8Array.of(1), encodeValue(type.option, value)]);
  } else if ('vec' in type) {
    const items = value as unknown[];
    return concat([writeInt('u32', items.length), ...items.map((v) => encodeValue(type.vec, v))]);
  } else if ('array' in type) {
    const items = value as unknown[];
    if (items.length !== type.array[1]) throw new RangeError('array length mismatch');
    return concat(items.map((v) => encodeValue(type.array[0], v)));
  }
  throw new Error(`unsupported IDL type ${JSON.stringify(type)}`);
}

function decodeValue(type: IdlType, data: Uint8Array, at: number): [unknown, number] {
  if (typeof type === 'string') {
    if (type in INT_BYTES) {
      const n = readInt(type, data, at);
      return [INT_BYTES[type] <= 4 ? Number(n) : n, at + INT_BYTES[type]];
    }
    if (type === 'bool') return [data[at] === 1, at + 1];
    if (type === 'pubkey') return [new PublicKey(data.slice(at, at + 32)).toBase58(), at + 32];
    if (type === 'string') {
      const len = Number(readInt('u32', data, at));
      return [new TextDecoder().decode(data.slice(at + 4, at + 4 + len)), at + 4 + len];
    }
  } else if ('option' in type) {
    if (data[at] === 0) return [null, at + 1];
    return decodeValue(type.option, data, at + 1);
  } else if ('vec' in type) {
    const len = Number(readInt('u32', data, at));
    const out: unknown[] = [];
    let p = at + 4;
    for (let i = 0; i < len; i++) {
      const [v, n] = decodeValue(type.vec, data, p);
      out.push(v);
      p = n;
    }
    return [out, p];
  }
  throw new Error(`unsupported IDL type ${JSON.stringify(type)}`);
}

export function encodeInstruction(idl: IdlLike, name: string, args: Record<string, unknown>): Uint8Array {
  const def = idl.instructions.find((i) => i.name === name);
  if (!def) throw new Error(`IDL has no instruction ${name}`);
  return concat([Uint8Array.from(def.discriminator), ...def.args.map((a) => encodeValue(a.type, args[a.name]))]);
}

export function decodeInstruction(idl: IdlLike, data: Uint8Array): { name: string; data: Record<string, unknown> } | null {
  const head = data.slice(0, 8);
  const def = idl.instructions.find((i) => i.discriminator.every((b, k) => b === head[k]));
  if (!def) return null;
  const out: Record<string, unknown> = {};
  let at = 8;
  for (const a of def.args) {
    const [v, n] = decodeValue(a.type, data, at);
    out[a.name] = v;
    at = n;
  }
  return { name: def.name, data: out };
}
