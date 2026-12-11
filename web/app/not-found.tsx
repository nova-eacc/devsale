import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'not found', robots: { index: false, follow: true } };

export default function NotFound() {
  return (
    <div className="wrap">
      <div className="empty" style={{ marginTop: 40 }}>
        <b>nothing here.</b>a listing url holds a pump.fun mint or a streamflow lock address; this one doesn&apos;t match either.
        <div style={{ marginTop: 16 }}>
          <Link className="btn g" href="/">
            back to the market
          </Link>
        </div>
      </div>
    </div>
  );
}
