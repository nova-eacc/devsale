import { OG_SIZE, OG_TYPE, siteImage } from '@/lib/og';

export const size = OG_SIZE;
export const contentType = OG_TYPE;
export const alt = 'devsale: buy and sell creator fees and token locks';

export default function Image() {
  return siteImage();
}
