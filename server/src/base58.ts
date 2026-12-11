import { PublicKey } from '@solana/web3.js';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MAP = new Map<string, number>([...ALPHABET].map((c, i) => [c, i]));

export function b58decode(s: string): Buffer {
  const bytes: number[] = [];
  for (const ch of s) {
    let carry = MAP.get(ch);
    if (carry === undefined) throw new Error('invalid base58');
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j]! * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  let zeros = 0;
  while (zeros < s.length && s[zeros] === '1') zeros++;
  return Buffer.from([...new Array<number>(zeros).fill(0), ...bytes.reverse()]);
}

export function b58encode(b: Uint8Array): string {
  const digits = [0];
  for (const byte of b) {
    let carry = byte;
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j]! << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let zeros = '';
  for (const byte of b) {
    if (byte !== 0) break;
    zeros += '1';
  }
  return zeros + digits.reverse().map((d) => ALPHABET[d]).join('');
}

export const toBase58 = (b: Uint8Array) => (b.length === 32 ? new PublicKey(b).toBase58() : b58encode(b));

export function isPubkey(s: string): boolean {
  if (s.length < 32 || s.length > 44) return false;
  try {
    return b58decode(s).length === 32;
  } catch {
    return false;
  }
}
