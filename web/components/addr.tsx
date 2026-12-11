'use client';

import { useEffect, useRef, useState } from 'react';
import { shortAddr } from '@/lib/format';
import { explorerUrl, type ExplorerType } from '@/lib/routes';

/**
 * A base58 address as plain text, then a copy icon and, unless `explorer` is off, an icon that opens it on Solscan.
 * `fit` lets the address grow with the room it has: it shows 4…4, then 8…8, then the whole
 * address as its container widens (see `.addrc` in globals.css). Without `fit` it stays short.
 */
export function Addr({ address, head = 4, tail = 4, type = 'account', fit = false, explorer = true }: { address: string; head?: number; tail?: number; type?: ExplorerType; fit?: boolean; explorer?: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = () => {
    void navigator.clipboard?.writeText(address).then(() => {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1_400);
    });
  };

  return (
    <span className="addrc">
      <span className="addr atext" title={address}>
        {fit ? (
          <>
            <span className="a-s">{shortAddr(address, 4, 4)}</span>
            <span className="a-m">{shortAddr(address, 8, 8)}</span>
            <span className="a-f">{address}</span>
          </>
        ) : (
          shortAddr(address, head, tail)
        )}
      </span>
      <button type="button" className="aicon acopy" onClick={copy} title={copied ? 'copied' : 'copy address'} aria-label={`copy ${address}`} data-copied={copied || undefined}>
        {copied ? (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M2.5 6.5 5 9l4.5-6" />
          </svg>
        ) : (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
            <rect x="4" y="4" width="6.5" height="6.5" rx="1" />
            <path d="M8 4V2.5a1 1 0 0 0-1-1H2.5a1 1 0 0 0-1 1V7a1 1 0 0 0 1 1H4" />
          </svg>
        )}
      </button>
      <span className="acopied" aria-live="polite">{copied ? 'copied' : ''}</span>
      {explorer ? (
        <a className="aicon aext" href={explorerUrl(address, type)} target="_blank" rel="noreferrer" title="open on solscan" aria-label={`open ${address} on solscan`}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
            <path d="M4.5 2H2v8h8V7.5M7 2h3v3M10 2 5.5 6.5" />
          </svg>
        </a>
      ) : null}
    </span>
  );
}
