'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PublicKey } from '@solana/web3.js';
import { Avatar } from './avatar';
import { SendButton, SendStatus } from './send-button';
import { Steps } from './steps';
import { Button } from './ui/button';
import { useWallet } from './wallet-provider';
import { useWalletCoins, useWalletLocks } from '@/lib/api/hooks';
import { invalidateSoon } from '@/lib/api/query';
import type { Kind, WalletCoin, WalletLock } from '@/lib/api/types';
import { parseSharePct } from '@/lib/amount';
import { listFee, listLock } from '@/lib/chain/instructions';
import { dateLabel, sol, tokens } from '@/lib/format';
import { listingPath } from '@/lib/routes';
import { useSend } from '@/lib/send/use-send';

type Mode = 'fee' | 'lock';
const PRESETS = [100, 75, 50, 25];

const FEE_STEPS = [
  'Pick a coin you created and choose what share of its creator fees to sell. Your fees continue flowing to you while listed.',
  'Buyers inspect your 30-day fee history and place public bids. Their SOL stays escrowed in the devsale program.',
  'Accept the bid you want. One transaction pays you 90% of the bid, settles any pending fees, and routes the sold share to the buyer for good.',
];
const LOCK_STEPS = [
  'Pick a Streamflow lock you receive. Only non-cancelable, transferable locks can be listed.',
  'Buyers inspect the unlock schedule and place public bids. Their SOL stays escrowed in the devsale program.',
  'Accept the bid you want. One transaction pays you 90% of the bid and transfers the lock recipient to the buyer.',
];

const cantList = (reason?: string) => (reason ? (/can.?t list/i.test(reason) ? reason : `${reason} · can't list`) : "can't list");

export function SellPage() {
  const { session, connect, connecting } = useWallet();
  const address = session?.address ?? null;
  const [mode, setMode] = useState<Mode>('fee');
  const coins = useWalletCoins(address);
  const locks = useWalletLocks(address);
  const [coinId, setCoinId] = useState<string | null>(null);
  const [lockId, setLockId] = useState<string | null>(null);
  const [preset, setPreset] = useState<number | null>(100);
  const [other, setOther] = useState('');
  const [listed, setListed] = useState<{ kind: Kind; asset: string; label: string } | null>(null);

  const coinList = coins.data;
  const lockList = locks.data;
  useEffect(() => {
    if (coinList && !coinList.some((c) => c.mint === coinId && c.listable)) setCoinId(coinList.find((c) => c.listable)?.mint ?? null);
  }, [coinList, coinId]);
  useEffect(() => {
    if (lockList && !lockList.some((c) => c.contract === lockId && c.listable)) setLockId(lockList.find((c) => c.listable)?.contract ?? null);
  }, [lockList, lockId]);

  const coin = coinList?.find((c) => c.mint === coinId) ?? null;
  const lock = lockList?.find((c) => c.contract === lockId) ?? null;
  const shareBps = preset != null ? preset * 100 : parseSharePct(other);
  const shareOk = shareBps != null;

  const send = useSend({
    wallet: session,
    key: `${mode}:${mode === 'fee' ? `${coinId}:${shareBps}` : lockId}`,
    idleReason: mode === 'fee' ? 'pick a coin and a share' : 'pick a lock',
    build:
      session && mode === 'fee' && coin && shareOk
        ? () => listFee({ seller: session.publicKey, mint: new PublicKey(coin.mint), shareBps: shareBps! }).instructions
        : session && mode === 'lock' && lock
          ? () => listLock({ seller: session.publicKey, contract: new PublicKey(lock.contract), mint: new PublicKey(lock.mint) }).instructions
          : null,
    onDone: () => {
      if (mode === 'fee' && coin) setListed({ kind: 'fee', asset: coin.mint, label: `$${coin.symbol.toLowerCase()}` });
      if (mode === 'lock' && lock) setListed({ kind: 'lock', asset: lock.contract, label: `$${lock.symbol.toLowerCase()} lock` });
      invalidateSoon('coins:', 'locks:', 'listings', 'listing:', 'stats');
    },
  });

  let rateLine = '';
  if (coin && coin.rateBps !== null) {
    const r = coin.rateBps / 100;
    const f = (x: number) => +x.toFixed(x < 0.1 ? 3 : 2);
    if (!shareOk) rateLine = 'pick a share from 1% to 100%';
    else if (shareBps === 10000) rateLine = `the buyer gets all ${f(r)}% of every trade`;
    else rateLine = `the buyer gets ${f((r * shareBps!) / 10000)}% of every trade · you keep ${f((r * (10000 - shareBps!)) / 10000)}%`;
  }

  const cta =
    mode === 'fee'
      ? `sign & list ${shareOk && coin ? `${shareBps! / 100}% of ` : ''}${coin ? `$${coin.symbol.toLowerCase()}` : 'your coin'}`
      : `sign & list ${lock ? `$${lock.symbol.toLowerCase()} lock` : 'your lock'}`;

  return (
    <div className="wrap">
      <div className="flow">
        <div>
          <div className="filters" style={{ marginBottom: 20 }}>
            <button
              type="button"
              className="fchip"
              aria-pressed={mode === 'fee'}
              onClick={() => {
                setMode('fee');
                setListed(null);
              }}
            >
              creator fees
            </button>
            <button
              type="button"
              className="fchip"
              aria-pressed={mode === 'lock'}
              onClick={() => {
                setMode('lock');
                setListed(null);
              }}
            >
              a lock
            </button>
          </div>

          {mode === 'fee' ? (
            <div>
              <h2>list your coin.</h2>
              <p>sell your coin&apos;s future creator fees—in full or as a share—without giving up your tokens.</p>
              <span className="lbl" style={{ marginBottom: 8 }}>
                1 · pick a coin you created on pump.fun
              </span>
              <Picker connected={!!session} connecting={connecting} connect={connect} loading={coins.loading} empty={coinList?.length === 0} emptyText="no pump.fun coins created by this wallet.">
                {coinList?.map((c) => (
                  <CoinRow key={c.mint} c={c} on={c.mint === coinId} pick={() => c.listable && setCoinId(c.mint)} />
                ))}
              </Picker>
              <span className="lbl" style={{ margin: '22px 0 8px' }}>
                2 · how much of the fees to sell
              </span>
              <div className="filters" role="group" aria-label="share to sell">
                {PRESETS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="fchip"
                    aria-pressed={preset === p}
                    onClick={() => {
                      setPreset(p);
                      setOther('');
                    }}
                  >
                    {p}%
                  </button>
                ))}
                <label className="rin" style={{ flex: '0 0 104px' }}>
                  <input
                    id="pcto"
                    placeholder="other"
                    inputMode="numeric"
                    aria-label="other share in percent"
                    value={other}
                    onChange={(e) => {
                      setOther(e.target.value);
                      setPreset(e.target.value ? null : 100);
                    }}
                  />
                  <span style={{ padding: '0 10px 0 0' }}>%</span>
                </label>
              </div>
              <p className="hint" style={{ margin: '8px 0 0' }} data-testid="share-line">
                {rateLine}
              </p>
            </div>
          ) : (
            <div>
              <h2>list your lock.</h2>
              <p>sell a streamflow token lock before it unlocks. the buyer becomes its new recipient.</p>
              <span className="lbl" style={{ marginBottom: 8 }}>
                1 · pick a streamflow lock you receive
              </span>
              <Picker connected={!!session} connecting={connecting} connect={connect} loading={locks.loading} empty={lockList?.length === 0} emptyText="no streamflow locks received by this wallet.">
                {lockList?.map((c) => (
                  <LockRow key={c.contract} c={c} on={c.contract === lockId} pick={() => c.listable && setLockId(c.contract)} />
                ))}
              </Picker>
            </div>
          )}

          <span className="lbl" style={{ margin: '22px 0 0' }}>
            {mode === 'fee' ? '3' : '2'} · how the sale works
          </span>
          <div className="box">
            <div className="always">anyone can bid. you accept the bid you want.</div>
            <div className="always">nothing transfers on chain until you accept.</div>
            {mode === 'fee' ? (
              <div className="always">accepting sets the fee split for good. neither you nor the buyer can change it or resell it.</div>
            ) : (
              <div className="always">Accepting makes the buyer the lock&apos;s recipient for good.</div>
            )}
          </div>
          <p className="hint" style={{ margin: '12px 0 16px' }}>
            you receive 90% of the sale price. devsale keeps 10%.
          </p>
          {session ? (
            <SendButton send={send} label={cta} size="block" testId="sign-list" />
          ) : (
            <Button variant="primary" size="block" onClick={connect} disabled={connecting} data-testid="connect-to-list">
              {connecting ? 'connecting…' : 'connect to list'}
            </Button>
          )}
          <div style={{ marginTop: 12 }} aria-live="polite">
            {listed ? (
              <p className="okmsg" data-testid="listed">
                {listed.label} is live.{' '}
                <Link href={listingPath(listed.kind, listed.asset)} style={{ textDecoration: 'underline' }}>
                  open the listing
                </Link>
              </p>
            ) : (
              <p className="hint" style={{ margin: 0 }}>
                one signature to publish. bids can arrive immediately.
              </p>
            )}
            <SendStatus send={send} />
          </div>
        </div>
        <div>
          <div className="panel" style={{ position: 'sticky', top: 84 }}>
            <h3>how it works</h3>
            <Steps items={mode === 'fee' ? FEE_STEPS : LOCK_STEPS} />
          </div>
        </div>
      </div>
    </div>
  );
}

function Picker({ connected, connecting, connect, loading, empty, emptyText, children }: { connected: boolean; connecting: boolean; connect: () => void; loading: boolean; empty: boolean; emptyText: string; children: React.ReactNode }) {
  if (!connected) {
    return (
      <div className="empty" style={{ padding: '32px 20px' }}>
        <b>connect your wallet.</b>we read the pump.fun coins and streamflow locks eligible to list from your wallet.
        <div style={{ marginTop: 16 }}>
          <Button variant="primary" onClick={connect} disabled={connecting}>
            {connecting ? 'connecting…' : 'connect'}
          </Button>
        </div>
      </div>
    );
  }
  if (loading)
    return (
      <div className="mine" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="skel" style={{ height: 68 }} />
        ))}
      </div>
    );
  if (empty)
    return (
      <div className="empty" style={{ padding: '28px 20px' }}>
        {emptyText}
      </div>
    );
  return (
    <div className="mine" role="radiogroup">
      {children}
    </div>
  );
}

function CoinRow({ c, on, pick }: { c: WalletCoin; on: boolean; pick: () => void }) {
  return (
    <label className={on ? 'on' : undefined} style={c.listable ? undefined : { opacity: 0.5, cursor: 'not-allowed' }} data-testid={c.listable ? 'coin-row' : 'coin-row-disabled'}>
      <input type="radio" name="c" checked={on} disabled={!c.listable} onChange={pick} />
      <Avatar symbol={c.symbol} muted={!c.listable} />
      <div>
        <b style={{ font: '700 14px var(--mono)' }}>${c.symbol}</b>
        <div className="mut" style={{ font: '12px var(--mono)' }}>
          {c.listable ? (c.stage === 'grad' ? 'graduated' : 'bonding curve') : cantList(c.reason)}
        </div>
      </div>
      <div className="r">
        <b>{c.earned30d ? sol(c.earned30d.lamports) : '—'}</b>last 30 days
      </div>
    </label>
  );
}

function LockRow({ c, on, pick }: { c: WalletLock; on: boolean; pick: () => void }) {
  return (
    <label className={on ? 'on' : undefined} style={c.listable ? undefined : { opacity: 0.5, cursor: 'not-allowed' }} data-testid={c.listable ? 'lock-row' : 'lock-row-disabled'}>
      <input type="radio" name="lk" checked={on} disabled={!c.listable} onChange={pick} />
      <Avatar symbol={c.symbol} muted={!c.listable} />
      <div>
        <b style={{ font: '700 14px var(--mono)' }}>${c.symbol}</b>
        <div className="mut" style={{ font: '12px var(--mono)' }}>
          {c.listable ? `${tokens(c.tokens)} · unlocks ${dateLabel(c.unlockAt)}` : cantList(c.reason)}
        </div>
      </div>
      <div className="r">
        <b>{c.worth.lamports !== '0' ? sol(c.worth.lamports) : '—'}</b>worth now
      </div>
    </label>
  );
}
