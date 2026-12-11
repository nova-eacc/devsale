import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { ListingPage } from '@/components/listing-page';
import { listingPath } from '@/lib/routes';
import { isAddress, listingMetadata, loadListing } from '@/lib/seo';

type Props = { params: Promise<{ mint: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return listingMetadata('fee', (await params).mint);
}

/** A creator-fee listing, at the same path pump.fun gives the coin. */
export default async function Page({ params }: Props) {
  const { mint } = await params;
  if (!isAddress(mint)) notFound();
  const d = await loadListing(mint);
  if (d && d.listing.kind !== 'fee') permanentRedirect(listingPath(d.listing.kind, mint));
  return <ListingPage asset={mint} initial={d} />;
}
