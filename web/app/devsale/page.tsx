import type { Metadata } from 'next';
import { TokenPage } from '@/components/token-page';

export const metadata: Metadata = {
  title: '$devsale token',
  description: 'part of every devsale fee buys back $devsale and burns it. the token has no other role.',
  alternates: { canonical: '/devsale' },
};

export default function Page() {
  return <TokenPage />;
}
