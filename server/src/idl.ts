import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { toBase58 } from './base58.js';

export type Ty =
  | string
  | { vec: Ty }
  | { option: Ty }
  | { array: [Ty, number] }
  | { defined: string | { name: string } };

type FieldDef = Ty | { name: string; type: Ty };

export interface Idl {
  address?: string;
  accounts?: { name: string; discriminator: number[] }[];
  events?: { name: string; discriminator: number[] }[];
  types: { name: string; type: { kind: string; fields?: FieldDef[]; variants?: { name: string; fields?: FieldDef[] }[] } }[];
}

export type Decoded = Record<string, any>;

class Eof extends Error {}

class Reader {
  o = 0;
  constructor(readonly b: Buffer) {}
  take(n: number) {
    if (this.o + n > this.b.length) throw new Eof();
    const s = this.b.subarray(this.o, this.o + n);
    this.o += n;
    return s;
  }
}

const u128 = (b: Buffer) => b.readBigUInt64LE(0) + (b.readBigUInt64LE(8) << 64n);

function read(idl: Idl, ty: Ty, r: Reader): unknown {
  if (typeof ty === 'string') {
    switch (ty) {
      case 'bool': return r.take(1)[0] === 1;
      case 'u8': return r.take(1)[0]!;
      case 'i8': return r.take(1).readInt8(0);
      case 'u16': return r.take(2).readUInt16LE(0);
      case 'i16': return r.take(2).readInt16LE(0);
      case 'u32': return r.take(4).readUInt32LE(0);
      case 'i32': return r.take(4).readInt32LE(0);
      case 'u64': return r.take(8).readBigUInt64LE(0);
      case 'i64': return r.take(8).readBigInt64LE(0);
      case 'u128': return u128(r.take(16));
      case 'i128': return BigInt.asIntN(128, u128(r.take(16)));
      case 'pubkey': return toBase58(r.take(32));
      case 'string': return r.take(r.take(4).readUInt32LE(0)).toString('utf8');
      case 'bytes': return r.take(r.take(4).readUInt32LE(0));
      default: throw new Error(`unsupported idl type ${ty}`);
    }
  }
  if ('vec' in ty) {
    const n = r.take(4).readUInt32LE(0);
    if (n > 100_000) throw new Eof();
    return Array.from({ length: n }, () => read(idl, ty.vec, r));
  }
  if ('option' in ty) return r.take(1)[0] === 1 ? read(idl, ty.option, r) : null;
  if ('array' in ty) return Array.from({ length: ty.array[1] }, () => read(idl, ty.array[0], r));
  const name = typeof ty.defined === 'string' ? ty.defined : ty.defined.name;
  const def = idl.types.find((t) => t.name === name);
  if (!def) throw new Error(`idl type ${name} missing`);
  if (def.type.kind === 'struct') return readFields(idl, def.type.fields ?? [], r, false);
  const variant = def.type.variants![r.take(1)[0]!]!;
  return variant.fields ? { [variant.name]: readFields(idl, variant.fields, r, false) } : variant.name;
}

function readFields(idl: Idl, fields: FieldDef[], r: Reader, tolerant: boolean): Decoded {
  const out: Decoded = {};
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i]!;
    const named = typeof f === 'object' && 'name' in f && 'type' in f;
    try {
      out[named ? f.name : String(i)] = read(idl, named ? f.type : (f as Ty), r);
    } catch (e) {
      if (tolerant && e instanceof Eof) break;
      throw e;
    }
  }
  return out;
}

export interface DecodeOptions {
  tolerant?: boolean;
}

export function decodeType(idl: Idl, typeName: string, data: Buffer, opts: DecodeOptions = {}): Decoded {
  const def = idl.types.find((t) => t.name === typeName);
  if (!def) throw new Error(`idl type ${typeName} missing`);
  return readFields(idl, def.type.fields ?? [], new Reader(data), opts.tolerant ?? false);
}

export const discriminator = (kind: 'account' | 'event', name: string) =>
  createHash('sha256').update(`${kind}:${name}`).digest().subarray(0, 8);

export function loadIdl(url: URL): Idl {
  return JSON.parse(readFileSync(url, 'utf8')) as Idl;
}

export function idlDiscriminator(idl: Idl, kind: 'accounts' | 'events', name: string): Buffer {
  const d = idl[kind]?.find((x) => x.name === name)?.discriminator;
  if (!d) throw new Error(`idl has no ${kind} ${name}`);
  return Buffer.from(d);
}

export function decodeAccount(idl: Idl, name: string, data: Buffer, opts: DecodeOptions = {}): Decoded | null {
  if (data.length < 8 || !data.subarray(0, 8).equals(idlDiscriminator(idl, 'accounts', name))) return null;
  return decodeType(idl, name, data.subarray(8), opts);
}

export const EVENT_CPI_TAG = Buffer.from('e445a52e51cb9a1d', 'hex');

export function decodeEventBody(idl: Idl, name: string, body: Buffer): Decoded {
  return decodeType(idl, name, body, { tolerant: true });
}
