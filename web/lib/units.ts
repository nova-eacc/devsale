export const LAMPORTS_PER_SOL = 1_000_000_000n;
export const MIN_BID_LAMPORTS = 10_000_000n;
export const FEE_BPS = 1000n;

export function lamportsToUsd(lamports: bigint | string, solUsd: number): number {
  return (Number(lamports) / 1e9) * solUsd;
}

export function split(lamports: bigint): { seller: bigint; fee: bigint } {
  const fee = (lamports * FEE_BPS) / 10_000n;
  return { seller: lamports - fee, fee };
}

export const lamportsToSolString = (lamports: bigint): string => {
  const whole = lamports / LAMPORTS_PER_SOL;
  const frac = (lamports % LAMPORTS_PER_SOL).toString().padStart(9, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
};
