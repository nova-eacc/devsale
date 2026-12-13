export interface Config {
  rpcUrls: string[];
  rpcRps: number;
  usingPublicRpc: boolean;
  port: number;
  /** Address to listen on; 127.0.0.1 unless HOST says otherwise (the tunnel connects locally). */
  host: string;
  dataDir: string;
  programId: string | null;
  maxBackfillTx: number;
  feeConcurrency: number;
  indexer: boolean;
  corsOrigin: string;
  trustProxy: boolean;
  /** SOL_USD: a fixed SOL price instead of the price sources, for local runs. */
  solUsdFixed: number | null;
  /** DEVSALE_TOKEN_MINT: the $devsale mint once it exists. */
  tokenMint: string | null;
  /** DEMO_LISTINGS=0 turns the sample listings off; otherwise they show until enough real ones exist. */
  demoListings: boolean;
}

const PUBLIC_RPC = 'https://api.mainnet-beta.solana.com';
const PUBLIC_RPS = 5;

const int = (v: string | undefined, d: number) => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) && n > 0 ? Math.floor(n) : d;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const urls = (env.RPC_SOLANA_URL ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const usingPublicRpc = urls.length === 0;
  return {
    rpcUrls: usingPublicRpc ? [PUBLIC_RPC] : urls,
    rpcRps: usingPublicRpc ? PUBLIC_RPS : int(env.RPC_RPS, 50),
    usingPublicRpc,
    port: int(env.PORT, 4800),
    host: env.HOST?.trim() || '127.0.0.1',
    dataDir: env.DATA_DIR ?? '.data',
    programId: env.DEVSALE_PROGRAM_ID?.trim() || null,
    maxBackfillTx: int(env.MAX_BACKFILL_TX, 150_000),
    feeConcurrency: int(env.FEE_CONCURRENCY, 12),
    indexer: env.INDEXER !== '0',
    corsOrigin: env.CORS_ORIGIN ?? '*',
    trustProxy: env.TRUST_PROXY === '1',
    solUsdFixed: Number(env.SOL_USD) > 0 ? Number(env.SOL_USD) : null,
    tokenMint: env.DEVSALE_TOKEN_MINT?.trim() || null,
    demoListings: env.DEMO_LISTINGS !== '0',
  };
}
