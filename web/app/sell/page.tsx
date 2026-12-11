import type { Metadata } from 'next';
import { SellPage } from '@/components/sell-page';

export const metadata: Metadata = {
  title: 'sell your pump.fun creator fees or token lock',
  description: 'list all or part of your pump.fun coin\'s creator fees, or a streamflow lock, with one signature. buyers bid in sol and you accept the bid you want.',
  alternates: { canonical: '/sell' },
};

export default function Page() {
  return <SellPage />;
}
