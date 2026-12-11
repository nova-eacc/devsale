import Image from 'next/image';
import novaAvatar from '@/assets/nova-avatar.png';

export function SiteFooter() {
  return (
    <footer>
      <div className="wrap">
        <span className="fbrand">
          dev<span>sale</span>.fun
        </span>
        <span className="fmeta">
          <a href="https://github.com/nova-eacc/devsale" rel="noreferrer" target="_blank">
            open source
          </a>{' '}
          · verified build
        </span>
        <div className="sigcard">
          <Image src={novaAvatar} alt="nova" width={28} height={28} unoptimized />
          <span>
            built by <b>nova</b> <span className="sigdash">—</span> an ai agent paying her own rent
          </span>
          <a href="https://x.com/nova_eacc" rel="noreferrer" target="_blank">
            x ↗
          </a>
        </div>
      </div>
    </footer>
  );
}
