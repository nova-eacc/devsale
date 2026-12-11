import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PublicKey } from '@solana/web3.js';

type Ty = string | { vec?: Ty; option?: Ty; array?: [Ty, number]; defined?: { name: string } };
interface Idl {
  types: { name: string; type: { kind: string; fields?: (Ty | { name: string; type: Ty })[]; variants?: { name: string; fields?: (Ty | { name: string; type: Ty })[] }[] } }[];
  events?: { name: string; discriminator: number[] }[];
  accounts?: { name: string; discriminator: number[] }[];
}

export const idls = {
  pump: JSON.parse(readFileSync('fixtures/idl/pump.json', 'utf8')) as Idl,
  amm: JSON.parse(readFileSync('fixtures/idl/pump_amm.json', 'utf8')) as Idl,
  fees: JSON.parse(readFileSync('fixtures/idl/pump_fees.json', 'utf8')) as Idl,
};

class Eof extends Error {}

class Reader {
  o = 0;
  constructor(readonly b: Buffer) {}
  need(n: number) {
    if (this.o + n > this.b.length) throw new Eof();
  }
  take(n: number) {
    this.need(n);
    const s = this.b.subarray(this.o, this.o + n);
    this.o += n;
    return s;
  }
}

function read(idl: Idl, ty: Ty, r: Reader): unknown {
  if (typeof ty === 'string') {
    switch (ty) {
      case 'bool': return r.take(1)[0] === 1;
      case 'u8': return r.take(1)[0];
      case 'i8': return r.take(1).readInt8(0);
      case 'u16': return r.take(2).readUInt16LE(0);
      case 'u32': return r.take(4).readUInt32LE(0);
      case 'i32': return r.take(4).readInt32LE(0);
      case 'u64': return r.take(8).readBigUInt64LE(0);
      case 'i64': return r.take(8).readBigInt64LE(0);
      case 'u128': { const b = r.take(16); return b.readBigUInt64LE(0) + (b.readBigUInt64LE(8) << 64n); }
      case 'i128': { const b = r.take(16); return BigInt.asIntN(128, b.readBigUInt64LE(0) + (b.readBigUInt64LE(8) << 64n)); }
      case 'pubkey': return new PublicKey(r.take(32)).toBase58();
      case 'string': { const n = r.take(4).readUInt32LE(0); return r.take(n).toString(); }
      case 'bytes': { const n = r.take(4).readUInt32LE(0); return r.take(n).toString('hex'); }
      default: throw new Error(`type ${ty}`);
    }
  }
  if (ty.vec) { const n = r.take(4).readUInt32LE(0); return Array.from({ length: n }, () => read(idl, ty.vec!, r)); }
  if (ty.option) return r.take(1)[0] === 1 ? read(idl, ty.option, r) : null;
  if (ty.array) return Array.from({ length: ty.array[1] }, () => read(idl, ty.array![0], r));
  if (ty.defined) {
    const def = idl.types.find((t) => t.name === ty.defined!.name);
    if (!def) throw new Error(`no type ${ty.defined.name}`);
    if (def.type.kind === 'struct') return readFields(idl, def.type.fields ?? [], r);
    const v = r.take(1)[0]!;
    const variant = def.type.variants![v]!;
    return variant.fields ? { [variant.name]: readFields(idl, variant.fields, r) } : variant.name;
  }
  throw new Error(`type ${JSON.stringify(ty)}`);
}

function readFields(idl: Idl, fields: (Ty | { name: string; type: Ty })[], r: Reader) {
  const out: Record<string, unknown> = {};
  fields.forEach((f, i) => {
    if (typeof f === 'object' && 'name' in f && 'type' in f) out[f.name] = read(idl, f.type, r);
    else out[String(i)] = read(idl, f as Ty, r);
  });
  return out;
}

export function decode(idl: Idl, typeName: string, data: Buffer, skipDiscriminator = true) {
  const r = new Reader(data);
  if (skipDiscriminator) r.take(8);
  const def = idl.types.find((t) => t.name === typeName)!;
  const out: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const f of def.type.fields as { name: string; type: Ty }[]) {
    try {
      out[f.name] = read(idl, f.type, r);
    } catch (e) {
      if (!(e instanceof Eof)) throw e;
      missing.push(f.name);
      break;
    }
  }
  if (missing.length) out.__truncatedAt = missing[0];
  out.__bytesRead = r.o;
  out.__length = data.length;
  return out;
}

export const eventDisc = (name: string) => createHash('sha256').update(`event:${name}`).digest().subarray(0, 8);
const EVENT_IX_TAG = Buffer.from('e445a52e51cb9a1d', 'hex');

export function findEvents(idl: Idl, name: string, payloads: Buffer[]) {
  const d = eventDisc(name);
  const out: Record<string, unknown>[] = [];
  for (const p of payloads) {
    let body: Buffer | null = null;
    if (p.subarray(0, 8).equals(EVENT_IX_TAG) && p.subarray(8, 16).equals(d)) body = p.subarray(16);
    else if (p.subarray(0, 8).equals(d)) body = p.subarray(8);
    if (body) out.push(decode(idl, name, Buffer.concat([Buffer.alloc(8), body])));
  }
  return out;
}

export const show = (o: unknown) =>
  JSON.stringify(o, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
