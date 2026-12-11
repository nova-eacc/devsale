import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SoldPage } from '@/components/sold-page';

export const metadata: Metadata = {
  title: 'sold creator fees and locks',
  description: 'every devsale sale, settled on chain: which creator fees and token locks sold, for how much sol, and to which wallet.',
  alternates: { canonical: '/sold' },
};

export default function Page() {
  return (
    <Suspense fallback={null}>
      <SoldPage />
    </Suspense>
  );
}
