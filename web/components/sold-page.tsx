'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Addr } from './addr';
import { Amt } from './amount';
import { Avatar } from './avatar';
import { Pagination } from './pagination';
import { useSold } from '@/lib/api/hooks';
import { pctFromBps, timeAgo } from '@/lib/format';

export function SoldPage() {
  const router = useRouter();
  const params = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const { data } = useSold(page);
  return (
    <div className="wrap">
      <div className="crumb">
        <Link href="/">market</Link> / <span style={{ color: 'var(--t)' }}>sold</span>
      </div>
      <div className="phead">
        <h2>sold</h2>
        <p>completed creator-fee and token-lock sales, settled on chain in one transaction.</p>
      </div>
      <div className="panel">
        <h3>
          recent settlements <span>newest first</span>
        </h3>
        <div className="tblw soldw" style={{ border: 0 }}>
          <table className="tbl stack soldt" data-testid="sold">
            <thead>
              <tr>
                <th>sold</th>
                <th>type</th>
                <th>share</th>
                <th>price</th>
                <th>buyer</th>
                <th>when</th>
              </tr>
            </thead>
            <tbody>
              {data ? (
                data.items.length ? (
                  data.items.map((s) => (
                    <tr key={s.asset}>
                      <td className="c-coin">
                        <div className="coin">
                          <Avatar symbol={s.symbol} size={30} />
                          <b>${s.symbol}</b>
                        </div>
                      </td>
                      <td className="c-type">
                        <span className={s.kind === 'lock' ? 'chip lk' : 'chip'}>{s.kind === 'fee' ? 'creator fees' : 'lock'}</span>
                      </td>
                      <td className={s.kind === 'fee' ? 'c-share' : 'c-share none'}>
                        <span className="mlab">share </span>
                        {s.kind === 'fee' ? pctFromBps(s.shareBps) : '—'}
                      </td>
                      <td className="c-price">
                        <Amt m={s.price} />
                      </td>
                      <td className="c-buyer">
                        <span className="mlab">buyer </span>
                        <Addr address={s.buyer} fit />
                      </td>
                      <td className="mut c-when">{timeAgo(s.soldAt)}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={6} className="mut" style={{ textAlign: 'left' }}>
                      nothing sold yet.
                    </td>
                  </tr>
                )
              ) : (
                Array.from({ length: 6 }, (_, i) => (
                  <tr key={i}>
                    <td colSpan={6}>
                      <div className="skel" style={{ height: 30 }} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      {data ? <Pagination page={page} total={data.total} onPage={(p) => router.replace(p > 1 ? `/sold?page=${p}` : '/sold')} /> : null}
    </div>
  );
}
