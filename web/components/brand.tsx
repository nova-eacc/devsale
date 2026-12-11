import { useId } from 'react';

export function Logo({ size = 30, ring = 5, className }: { size?: number; ring?: number; className?: string }) {
  const id = useId();
  const gradId = `ds-bg-${id}`;
  const strokeId = `ds-ring-${id}`;
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" className={className}>
      <defs>
        <radialGradient id={gradId} cx="38%" cy="32%" r="70%">
          <stop offset="0%" stopColor="#12221b" />
          <stop offset="65%" stopColor="#090e15" />
          <stop offset="100%" stopColor="#07090f" />
        </radialGradient>
        <linearGradient id={strokeId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#42f5a4" />
          <stop offset="55%" stopColor="#22e08a" />
          <stop offset="100%" stopColor="#149e60" />
        </linearGradient>
      </defs>
      <circle cx="50" cy="50" r="48" fill={`url(#${gradId})`} />
      <circle cx="50" cy="50" r="41" fill="none" stroke="rgba(34, 224, 138, 0.14)" strokeWidth="1.5" />
      <circle cx="50" cy="50" r="46.5" fill="none" stroke={`url(#${strokeId})`} strokeWidth={ring} />
      <text
        x="43"
        y="66"
        textAnchor="middle"
        fontFamily='"IBM Plex Mono", ui-monospace, monospace'
        fontWeight="700"
        fontSize={ring > 4 ? 52 : 50}
        fill="#22e08a"
      >
        $
      </text>
      <rect className="blink" x="61" y="60" width="18" height={ring > 4 ? 7 : 6} rx="1.2" fill="#eef2f8" />
    </svg>
  );
}
