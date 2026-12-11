'use client';

import { useState } from 'react';
import { Amt, Approx } from './amount';
import { Logo } from './brand';
import { useToken } from '@/lib/api/hooks';
import { BUYBACK_SHARE } from '@/lib/constants';
import { env } from '@/lib/env';
import { sol, timeAgo, tokens } from '@/lib/format';
import { explorerUrl } from '@/lib/routes';

export function TokenPage() {
  const { data, loading } = useToken();
  const [copied, setCopied] = useState(false);
  const address = data?.address ?? env.tokenAddress ?? '';
  // The worked example uses the last accepted bid, or 50 SOL before the first sale.
  const sale = BigInt(data?.lastSale?.lamports ?? '50000000000');
  const fee = sale / 10n;
  const buyback = BigInt(Math.round(Number(fee) * BUYBACK_SHARE));

  const copy = () => {
    if (!address) return;
    void navigator.clipboard?.writeText(address).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="wrap">
      <div className="thead">
        <Logo size={72} ring={3.5} />
        <div>
          <h2>
            <span>$</span>devsale
          </h2>
          <p>part of every devsale fee buys back $devsale from the market and burns it.</p>
        </div>
      </div>
      <span className="lbl" style={{ marginBottom: 8 }}>
        token address
      </span>
      <div className="addrbox" style={{ maxWidth: 660 }}>
        <code data-testid="token-address">{address || 'announced at launch'}</code>
        <button className="btn" type="button" onClick={copy} disabled={!address}>
          {copied ? 'copied' : 'copy'}
        </button>
        {address ? (
          <a className="btn g" href={`https://pump.fun/coin/${address}`} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
            pump.fun ↗
          </a>
        ) : null}
      </div>
      <div className="tgrid">
        <div>
          <span className="lbl">bought back so far</span>
          <Amt m={data?.boughtBack} />
          <small>{data?.boughtBack ? `from ${data.salesCount} sales` : loading ? ' ' : data ? 'no buybacks yet' : 'no sales yet'}</small>
        </div>
        <div>
          <span className="lbl">burned</span>
          <b>{data?.burnedTokens != null ? tokens(data.burnedTokens) : '—'}</b>
          <small>{data?.burnedPct != null && data.supply != null ? `${+data.burnedPct.toFixed(2)}% of the ${tokens(data.supply)} supply` : ' '}</small>
        </div>
        <div>
          <span className="lbl">last buyback</span>
          <Amt m={data?.lastBuyback?.amount} />
          <small>{data?.lastBuyback ? timeAgo(data.lastBuyback.at) : ' '}</small>
        </div>
      </div>
      <div className="tcols">
        <div className="panel">
          <h3>where a sale&apos;s money goes</h3>
          <div className="flowline">
            <div>
              <span>accepted bid</span>
              <span>{sol(sale)}</span>
            </div>
            <div>
              <span>dev receives · 90%</span>
              <span>{sol(sale - fee)}</span>
            </div>
            <div>
              <span>devsale fee · 10%</span>
              <span>{sol(fee)}</span>
            </div>
            <div>
              <span>buys back $devsale · {Math.round(BUYBACK_SHARE * 100)}% of the fee</span>
              <b>{sol(buyback)}</b>
            </div>
            <div>
              <span>bought tokens</span>
              <b>burned</b>
            </div>
          </div>
          <p className="hint" style={{ margin: 0, padding: '0 16px 16px' }}>
            The token has no other role: no staking, no voting, no fee share.
          </p>
        </div>
        <div className="panel">
          <h3>
            recent buybacks <span>every one is burned</span>
          </h3>
          <div className="tblw" style={{ border: 0 }}>
            <table className="tbl stack buyt">
              <thead>
                <tr>
                  <th>when</th>
                  <th>from the sale of</th>
                  <th>spent</th>
                  <th>burned</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data?.recent.length ? (
                  data.recent.map((r) => (
                    <tr key={r.tx}>
                      <td className="mut c-when">{timeAgo(r.at)}</td>
                      <td className="c-sym">
                        ${r.symbol.toLowerCase()}
                      </td>
                      <td className="c-spent">
                        {sol(r.spent.lamports)}
                        <Approx lamports={r.spent.lamports} fallback={r.spent.usd} />
                      </td>
                      <td className="c-burned">
                        <span className="mlab">burned </span>
                        {r.burned.toLocaleString('en-US')}
                      </td>
                      <td className="c-tx">
                        <a href={explorerUrl(r.tx, 'tx')} className="addr" style={{ color: 'var(--g)', textDecoration: 'none' }} target="_blank" rel="noreferrer">
                          tx ↗
                        </a>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5} className="mut" style={{ textAlign: 'left' }}>
                      {loading ? ' ' : 'no buybacks yet.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
