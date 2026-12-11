'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Logo } from './brand';
import { useWallet } from './wallet-provider';
import { shortAddr } from '@/lib/format';
import { isListingPath } from '@/lib/routes';

export function SiteHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const params = useSearchParams();
  const urlQ = params.get('q') ?? '';
  const [q, setQ] = useState(urlQ);
  const input = useRef<HTMLInputElement>(null);
  const { session, connecting, connect, disconnect, error } = useWallet();

  useEffect(() => setQ(urlQ), [urlQ]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key === '/' && !(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable))) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  const search = (value: string) => {
    setQ(value);
    const p = new URLSearchParams(pathname === '/' ? params.toString() : '');
    if (value) p.set('q', value);
    else p.delete('q');
    p.delete('page');
    const url = p.toString() ? `/?${p}` : '/';
    if (pathname === '/') router.replace(url, { scroll: false });
    else router.push(url);
  };

  const on = (href: string) => (pathname === href || (href === '/' && isListingPath(pathname)) ? 'on' : undefined);

  return (
    <header className="top">
      <div className="wrap">
        <Link className="brand" href="/" aria-label="devsale home">
          <Logo size={32} />
          <b>
            dev<span>sale</span>
          </b>
        </Link>
        <nav className="main" aria-label="main">
          <Link className={on('/')} href="/">
            market
          </Link>
          <Link className={on('/sold')} href="/sold">
            sold
          </Link>
          <Link className={`tok ${on('/devsale') ?? ''}`} href="/devsale">
            <span>$</span>devsale
          </Link>
        </nav>
        <div className="sp"></div>
        <label className="cmd">
          <b>$</b>
          <input
            ref={input}
            type="search"
            placeholder="search"
            aria-label="search coins"
            autoComplete="off"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
          {q ? (
            <button
              type="button"
              className="cmdx"
              aria-label="clear search"
              onClick={() => {
                search('');
                input.current?.focus();
              }}
            >
              ×
            </button>
          ) : (
            <kbd>/</kbd>
          )}
        </label>
        <Link className="btn ghost" href="/sell">
          list for sale
        </Link>
        {session ? (
          <button className="btn wallet" type="button" onClick={disconnect} title="disconnect wallet" data-testid="wallet-button">
            <span className="wdot" aria-hidden="true" />
            <span className="addr">{shortAddr(session.address)}</span>
          </button>
        ) : (
          <button className="btn g" type="button" onClick={connect} disabled={connecting} data-testid="connect">
            {connecting ? 'connecting…' : 'connect'}
          </button>
        )}
      </div>
      {error ? (
        <div className="wrap" role="alert">
          <p className="err" style={{ margin: 0, padding: '0 0 10px' }}>
            {error}
          </p>
        </div>
      ) : null}
    </header>
  );
}
