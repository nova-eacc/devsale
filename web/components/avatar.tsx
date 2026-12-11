const COL = ['#ffb84d', '#ff9db0', '#7cf2b8', '#9fd3ff', '#ffd36b', '#c8a6ff', '#ff8a5b', '#a7f0ff', '#b9f27c', '#f2a7ff'];

export const colorFor = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return COL[h % COL.length];
};

export function Avatar({ symbol, size, muted }: { symbol: string; size?: number; muted?: boolean }) {
  const style = { background: muted ? '#5d6679' : colorFor(symbol), ...(size ? { width: size, height: size } : {}) };
  return (
    <div className="av" style={style} aria-hidden="true">
      {symbol.slice(0, 2).toUpperCase()}
    </div>
  );
}
