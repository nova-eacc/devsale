const clean = (v: string | undefined) => (v && v.trim() ? v.trim() : undefined);

export const env = {
  apiUrl: clean(process.env.NEXT_PUBLIC_API_URL),
  rpcUrl: clean(process.env.NEXT_PUBLIC_RPC_URL),
  reownProjectId: clean(process.env.NEXT_PUBLIC_REOWN_PROJECT_ID),
  programId: clean(process.env.NEXT_PUBLIC_PROGRAM_ID),
  feeRecipient: clean(process.env.NEXT_PUBLIC_FEE_RECIPIENT),
  tokenAddress: clean(process.env.NEXT_PUBLIC_DEVSALE_TOKEN),
  /** Mock API and RPC: explicit with NEXT_PUBLIC_MOCK=1, or implied in development when no API URL is set. Never implied in production. */
  mock: process.env.NEXT_PUBLIC_MOCK === '1' || (!clean(process.env.NEXT_PUBLIC_API_URL) && process.env.NODE_ENV !== 'production'),
  e2e: process.env.NEXT_PUBLIC_E2E === '1',
  githubUrl: clean(process.env.NEXT_PUBLIC_GITHUB_URL) ?? 'https://github.com/nova-eacc',
};

export const PUBLIC_RPC = 'https://api.mainnet-beta.solana.com';
