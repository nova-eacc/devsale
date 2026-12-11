import { Suspense } from 'react';
import { Market } from '@/components/market';

export default function Page() {
  return (
    <Suspense fallback={null}>
      <Market />
    </Suspense>
  );
}
