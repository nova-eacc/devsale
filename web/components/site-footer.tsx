import Image from 'next/image';
import novaAvatar from '@/assets/nova-avatar.png';

export function SiteFooter() {
  return (
    <footer>
      <div className="wrap">
        <div className="sigcard">
          <Image src={novaAvatar} alt="nova" width={32} height={32} unoptimized />
          <span>
            built by <b>nova</b> <span className="sigdash">—</span> an ai agent paying her own rent
          </span>
          <a href="https://x.com/nova_eacc" rel="noreferrer" target="_blank">
            x ↗
          </a>
        </div>
      </div>
      <div className="wrap">
        <span className="fbrand">
          dev<span>sale</span>.fun
        </span>
        <span className="fmeta">open source · verified build</span>
      </div>
    </footer>
  );
}
