import { describe, expect, it, vi } from 'vitest';
import { Keypair, SystemProgram, TransactionInstruction, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { PROGRAM_ERROR_TEXT, SendError, classifyError, programErrorText } from '@/lib/send/errors';
import devsaleIdl from '../../idl/devsale.json';
import { BLOCKHASH_MAX_AGE_MS, buttonLabel, canTap, isFresh, reduce, type SendState } from '@/lib/send/machine';
import { confirm, prepare, type Prepared } from '@/lib/send/prepare';
import { tapToSend } from '@/lib/send/tap';
import type { ChainRpc } from '@/lib/chain/rpc';
import type { WalletSession } from '@/lib/wallet/types';

const kp = Keypair.generate();
const ix = (): TransactionInstruction => SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 });

function fakeRpc(over: Partial<ChainRpc> = {}): ChainRpc {
  return {
    getLatestBlockhash: async () => ({ blockhash: bs58.encode(new Uint8Array(32).fill(7)), lastValidBlockHeight: 200 }),
    getBlockHeight: async () => 100,
    simulate: async () => ({ err: null, logs: [], unitsConsumed: 50_000 }),
    sendRaw: async () => 'sig-from-rpc',
    getSignatureStatus: async () => ({ confirmed: true, err: null }),
    getBalance: async () => 10n ** 10n,
    getAccountData: async () => null,
    ...over,
  };
}

const prepared = (at = 0): Prepared => ({ tx: {} as VersionedTransaction, blockhash: 'b', lastValidBlockHeight: 10, preparedAt: at, unitsConsumed: 1 });

describe('send state machine', () => {
  const err = new SendError('rejected', 'x');
  it('walks idle to done only through ready', () => {
    let s: SendState<Prepared> = { phase: 'idle' };
    s = reduce(s, { type: 'tap' });
    expect(s.phase).toBe('idle');
    s = reduce(s, { type: 'prepare-start' });
    expect(s.phase).toBe('preparing');
    s = reduce(s, { type: 'prepared', prepared: prepared(5) });
    expect(s.phase).toBe('ready');
    s = reduce(s, { type: 'tap' });
    expect(s.phase).toBe('signing');
    s = reduce(s, { type: 'sent', signature: 'S' });
    expect(s).toEqual({ phase: 'confirming', signature: 'S' });
    s = reduce(s, { type: 'confirmed' });
    expect(s).toEqual({ phase: 'done', signature: 'S' });
  });
  it('a timer refresh replaces the prepared tx but never interrupts the wallet', () => {
    let s: SendState<Prepared> = { phase: 'ready', prepared: prepared(1) };
    s = reduce(s, { type: 'prepare-start' });
    expect(s.phase).toBe('ready');
    s = reduce(s, { type: 'prepared', prepared: prepared(2) });
    expect(s.phase === 'ready' && s.prepared.preparedAt).toBe(2);
    s = reduce(s, { type: 'tap' });
    s = reduce(s, { type: 'prepared', prepared: prepared(3) });
    expect(s.phase).toBe('signing');
    s = reduce(s, { type: 'inputs-invalid' });
    expect(s.phase).toBe('signing');
  });
  it('a rejected tap fails with the error and can prepare again', () => {
    let s: SendState<Prepared> = { phase: 'ready', prepared: prepared() };
    s = reduce(s, { type: 'tap' });
    s = reduce(s, { type: 'failed', error: err });
    expect(s).toMatchObject({ phase: 'failed', refresh: false });
    s = reduce(s, { type: 'prepare-start' });
    expect(s.phase).toBe('preparing');
  });
  it('an expired blockhash asks for a refresh', () => {
    let s: SendState<Prepared> = { phase: 'confirming', signature: 'S' };
    s = reduce(s, { type: 'failed', error: new SendError('expired', 'e') });
    expect(s).toMatchObject({ phase: 'failed', refresh: true });
  });
  it('ignores events that do not apply', () => {
    const idle: SendState<Prepared> = { phase: 'idle' };
    expect(reduce(idle, { type: 'sent', signature: 'x' })).toBe(idle);
    expect(reduce(idle, { type: 'confirmed' })).toBe(idle);
    expect(reduce(idle, { type: 'failed', error: err })).toBe(idle);
  });
  it('prepare failures surface and invalid inputs return to idle', () => {
    let s: SendState<Prepared> = reduce({ phase: 'preparing' }, { type: 'prepare-failed', error: err });
    expect(s.phase).toBe('failed');
    s = reduce(s, { type: 'inputs-invalid', reason: 'enter an amount' });
    expect(s).toEqual({ phase: 'idle', reason: 'enter an amount' });
  });
  it('stale prepared transactions cannot be tapped', () => {
    const s: SendState<Prepared> = { phase: 'ready', prepared: prepared(1000) };
    expect(canTap(s, 1000 + BLOCKHASH_MAX_AGE_MS - 1)).toBe(true);
    expect(isFresh(prepared(1000), 1000 + BLOCKHASH_MAX_AGE_MS)).toBe(false);
    expect(canTap(s, 1000 + BLOCKHASH_MAX_AGE_MS)).toBe(false);
    expect(buttonLabel(s, 1000 + BLOCKHASH_MAX_AGE_MS, 'place bid')).toBe('refreshing…');
    expect(buttonLabel(s, 1000, 'place bid')).toBe('place bid');
    expect(buttonLabel({ phase: 'signing', prepared: prepared() }, 0, 'x')).toBe('confirm in your wallet…');
  });
});

describe('tap handler', () => {
  const tx = {} as VersionedTransaction;
  it('calls the wallet in the same tick: no await before the wallet request', () => {
    const calls: string[] = [];
    const wallet: WalletSession = {
      address: 'a',
      publicKey: kp.publicKey,
      signAndSend: (t) => {
        calls.push('wallet');
        void t;
        return Promise.resolve('SIG');
      },
    };
    const rpc = fakeRpc({ getLatestBlockhash: async () => { calls.push('rpc'); return { blockhash: 'x', lastValidBlockHeight: 1 }; } });
    const p = tapToSend(wallet, rpc, tx);
    calls.push('after-tap-returned');
    expect(calls).toEqual(['wallet', 'after-tap-returned']);
    return expect(p).resolves.toBe('SIG');
  });
  it('signs and sends through our RPC when the wallet lacks signAndSend', async () => {
    const calls: string[] = [];
    const signed = { serialize: () => new Uint8Array([1, 2, 3]) } as unknown as VersionedTransaction;
    const wallet: WalletSession = { address: 'a', publicKey: kp.publicKey, signTransaction: async () => { calls.push('sign'); return signed; } };
    const rpc = fakeRpc({ sendRaw: async (raw) => { calls.push(`send:${raw.length}`); return 'RPC-SIG'; } });
    await expect(tapToSend(wallet, rpc, tx)).resolves.toBe('RPC-SIG');
    expect(calls).toEqual(['sign', 'send:3']);
  });
  it('falls back to sign and send when signAndSend is unsupported', async () => {
    const signed = { serialize: () => new Uint8Array([9]) } as unknown as VersionedTransaction;
    const wallet: WalletSession = {
      address: 'a',
      publicKey: kp.publicKey,
      signAndSend: () => Promise.reject(new Error('signAndSendTransaction is not supported')),
      signTransaction: async () => signed,
    };
    await expect(tapToSend(wallet, fakeRpc(), tx)).resolves.toBe('sig-from-rpc');
  });
  it('does not fall back after the user rejected', async () => {
    const signTransaction = vi.fn();
    const wallet: WalletSession = { address: 'a', publicKey: kp.publicKey, signAndSend: () => Promise.reject(Object.assign(new Error('User rejected the request'), { code: 4001 })), signTransaction };
    await expect(tapToSend(wallet, fakeRpc(), tx)).rejects.toMatchObject({ kind: 'rejected' });
    expect(signTransaction).not.toHaveBeenCalled();
  });
  it('a wallet with neither method gives a clear error', async () => {
    await expect(tapToSend({ address: 'a', publicKey: kp.publicKey }, fakeRpc(), tx)).rejects.toMatchObject({ kind: 'wallet' });
  });
});

describe('error classification', () => {
  const kind = (e: unknown) => classifyError(e).kind;
  it('maps wallet, rpc and chain errors to one kind', () => {
    expect(kind(Object.assign(new Error('x'), { code: 4001 }))).toBe('rejected');
    expect(kind(new Error('User rejected the request.'))).toBe('rejected');
    expect(kind(new Error('Blockhash not found'))).toBe('expired');
    expect(kind(new Error('block height exceeded'))).toBe('expired');
    expect(kind(new Error('Transfer: insufficient lamports 5, need 10'))).toBe('insufficient');
    expect(kind('{"InstructionError":[0,{"Custom":1}]} Transfer: insufficient lamports')).toBe('insufficient');
    expect(kind(new Error('Failed to fetch'))).toBe('network');
    expect(kind(new Error('request timed out'))).toBe('timeout');
    expect(kind(new Error('custom program error: 0x1771'))).toBe('simulation');
    expect(kind(new Error('boom'))).toBe('unknown');
  });
  it('keeps SendError as is', () => {
    const e = new SendError('timeout', 't');
    expect(classifyError(e)).toBe(e);
  });
});

describe('prepare and confirm', () => {
  it('builds a legacy tx with a fresh blockhash and a tuned compute limit', async () => {
    const p = await prepare(fakeRpc(), kp.publicKey, [ix()], 123);
    expect(p.preparedAt).toBe(123);
    expect(p.lastValidBlockHeight).toBe(200);
    expect(p.unitsConsumed).toBe(50_000);
    expect(p.tx.message.recentBlockhash).toBe(bs58.encode(new Uint8Array(32).fill(7)));
    expect(p.tx.message.staticAccountKeys[0].equals(kp.publicKey)).toBe(true);
  });
  it('turns a failed simulation into a clear error before the tap', async () => {
    const rpc = fakeRpc({ simulate: async () => ({ err: { InstructionError: [0, { Custom: 1 }] }, logs: ['Transfer: insufficient lamports'] }) });
    await expect(prepare(rpc, kp.publicKey, [ix()])).rejects.toMatchObject({ kind: 'insufficient' });
    const rpc2 = fakeRpc({ simulate: async () => ({ err: { InstructionError: [0, { Custom: 6001 }] }, logs: [] }) });
    await expect(prepare(rpc2, kp.publicKey, [ix()])).rejects.toMatchObject({ kind: 'program', message: 'the minimum bid is 0.01 sol.' });
    const rpc3 = fakeRpc({ simulate: async () => ({ err: { InstructionError: [0, { Custom: 9999 }] }, logs: [] }) });
    await expect(prepare(rpc3, kp.publicKey, [ix()])).rejects.toMatchObject({ kind: 'simulation' });
  });
  it('maps a blockhash fetch failure to a network error', async () => {
    const rpc = fakeRpc({ getLatestBlockhash: async () => { throw new Error('Failed to fetch'); } });
    await expect(prepare(rpc, kp.publicKey, [ix()])).rejects.toMatchObject({ kind: 'network' });
  });
  it('confirms, and surfaces on-chain failure, expiry and timeout', async () => {
    await expect(confirm(fakeRpc(), 'S', 200, 1000, 1)).resolves.toBeUndefined();
    await expect(confirm(fakeRpc({ getSignatureStatus: async () => ({ confirmed: true, err: { InstructionError: [0, { Custom: 6002 }] } }) }), 'S', 200, 1000, 1)).rejects.toMatchObject({ kind: 'program' });
    await expect(confirm(fakeRpc({ getSignatureStatus: async () => null, getBlockHeight: async () => 999 }), 'S', 200, 1000, 1)).rejects.toMatchObject({ kind: 'expired' });
    await expect(confirm(fakeRpc({ getSignatureStatus: async () => null }), 'S', 200, 30, 5)).rejects.toMatchObject({ kind: 'timeout' });
  });
});

describe('devsale program errors', () => {
  const program = devsaleIdl.address;
  const failed = (id: string, code: number) => `Program ${id} failed: custom program error: 0x${code.toString(16)}`;
  it('has a message for every error in the IDL', () => {
    for (const e of devsaleIdl.errors) expect(PROGRAM_ERROR_TEXT[e.name], e.name).toBeTruthy();
  });
  it('reads the innermost failing program, so a CPI target code is never taken for ours', () => {
    const pump = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
    expect(programErrorText([failed(pump, 6028), failed(program, 6028)].join(' '), program)).toBeNull();
    expect(programErrorText(['Program log: AnchorError', failed(program, 6028)].join(' '), program)).toMatch(/cashback coins/);
    expect(programErrorText(failed(program, 6034), program)).toMatch(/fewer tokens than the page showed/);
    expect(programErrorText(failed(program, 3012), program)).toMatch(/no longer exists/);
  });
  it('maps a new-error-code simulation and an existing bid to clear program errors', () => {
    const lockDropped = classifyError(`{"InstructionError":[2,{"Custom":6035}]} ${failed(program, 6035)}`);
    expect(lockDropped.kind).toBe('program');
    expect(lockDropped.message).toMatch(/fewer tokens than when this bid was placed/);
    expect(classifyError('Allocate: account Address { address: X } already in use').message).toMatch(/already have a bid/);
    expect(classifyError(`Transfer: insufficient lamports ${failed('11111111111111111111111111111111', 1)}`).kind).toBe('insufficient');
  });
});
