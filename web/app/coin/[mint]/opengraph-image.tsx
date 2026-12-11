import { OG_SIZE, OG_TYPE, listingImage } from '@/lib/og';

export const size = OG_SIZE;
export const contentType = OG_TYPE;
export const alt = 'devsale listing';

export default async function Image({ params }: { params: Promise<{ mint: string }> }) {
  return listingImage((await params).mint);
}
