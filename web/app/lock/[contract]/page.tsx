import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { ListingPage } from '@/components/listing-page';
import { listingPath } from '@/lib/routes';
import { isAddress, listingMetadata, loadListing } from '@/lib/seo';

type Props = { params: Promise<{ contract: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return listingMetadata('lock', (await params).contract);
}

/** A Streamflow lock listing, by the lock's contract address. */
export default async function Page({ params }: Props) {
  const { contract } = await params;
  if (!isAddress(contract)) notFound();
  const d = await loadListing(contract);
  if (d && d.listing.kind !== 'lock') permanentRedirect(listingPath(d.listing.kind, contract));
  return <ListingPage asset={contract} initial={d} />;
}
