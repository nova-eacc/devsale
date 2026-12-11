import { pageList, totalPages } from '@/lib/listings-query';
import { PAGE_SIZE } from '@/lib/api/types';

export function Pagination({ page, total, onPage }: { page: number; total: number; onPage: (p: number) => void }) {
  if (!total) return null;
  const tot = totalPages(total);
  const from = (page - 1) * PAGE_SIZE;
  const shown = Math.min(PAGE_SIZE, total - from);
  return (
    <div className="pg">
      <span>
        showing {from + 1}–{from + shown} of {total}
      </span>
      <nav aria-label="pages">
        <button type="button" disabled={page === 1} onClick={() => onPage(page - 1)} aria-label="previous page">‹ prev</button>
        {pageList(page, tot).map((x, i) =>
          x === '…' ? (
            <span key={`g${i}`} className="gap num" aria-hidden="true">…</span>
          ) : (
            <button key={x} type="button" className="num" aria-current={x === page ? 'page' : undefined} aria-label={`page ${x}`} onClick={() => onPage(x)}>
              {x}
            </button>
          ),
        )}
        <button type="button" disabled={page === tot} onClick={() => onPage(page + 1)} aria-label="next page">next ›</button>
      </nav>
    </div>
  );
}
