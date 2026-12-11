import type { Metadata, Viewport } from 'next';
import { Suspense, type ReactNode } from 'react';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/700.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-sans/700.css';
import './globals.css';
import { SiteFooter } from '@/components/site-footer';
import { SiteHeader } from '@/components/site-header';
import { WalletProvider } from '@/components/wallet-provider';
import { env } from '@/lib/env';
import { SITE_URL } from '@/lib/routes';
import { SITE_DESCRIPTION, SITE_NAME } from '@/lib/seo';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: 'devsale · buy and sell creator fees and token locks', template: '%s · devsale' },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: ['pump.fun', 'creator fees', 'creator rewards', 'fee sharing', 'streamflow', 'token lock', 'solana', 'marketplace', 'bids', 'devsale'],
  alternates: { canonical: '/' },
  openGraph: { type: 'website', siteName: SITE_NAME, locale: 'en_US', url: '/', title: 'devsale · buy and sell creator fees and token locks', description: SITE_DESCRIPTION },
  twitter: { card: 'summary_large_image', title: 'devsale · buy and sell creator fees and token locks', description: SITE_DESCRIPTION },
  robots: { index: true, follow: true },
  formatDetection: { telephone: false, address: false, email: false },
};

/** Who the site is, for search engines: a website with its search, run by the devsale organization. */
const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'Organization', '@id': `${SITE_URL}/#org`, name: SITE_NAME, url: SITE_URL, logo: `${SITE_URL}/icon.png`, sameAs: [env.githubUrl] },
    {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#site`,
      name: SITE_NAME,
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      publisher: { '@id': `${SITE_URL}/#org` },
      potentialAction: { '@type': 'SearchAction', target: `${SITE_URL}/?q={search_term_string}`, 'query-input': 'required name=search_term_string' },
    },
  ],
};

export const viewport: Viewport = { themeColor: '#07090f', colorScheme: 'dark' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />
        <WalletProvider>
          <Suspense fallback={<div style={{ height: 61 }} />}>
            <SiteHeader />
          </Suspense>
          <main>{children}</main>
          <SiteFooter />
        </WalletProvider>
      </body>
    </html>
  );
}
