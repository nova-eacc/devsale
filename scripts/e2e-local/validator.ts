import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Connection } from '@solana/web3.js';
import { PUMP, PUMP_AMM, PUMP_FEES } from '../pump.ts';
import { STREAMFLOW } from '../streamflow.ts';

type FixtureAccount = { address: string; lamports: number; owner: string; executable: boolean; data: string };

export interface Ports {
  rpc: number;
  faucet: number;
  gossip: number;
  dynamic: [number, number];
}

export const DEFAULT_PORTS: Ports = {
  rpc: Number(process.env.E2E_RPC_PORT ?? 18899),
  faucet: Number(process.env.E2E_FAUCET_PORT ?? 19900),
  gossip: Number(process.env.E2E_GOSSIP_PORT ?? 18001),
  dynamic: [18100, 18200],
};

const STREAMFLOW_ACCOUNTS = ['treasury', 'withdrawor', 'feeOracle'];

/** Writes every fixture account the real pump, pump_amm, pump_fees and Streamflow binaries need as `--account` JSON files. */
export function writeAccountFiles(dir: string, root: string): { address: string; file: string }[] {
  mkdirSync(dir, { recursive: true });
  const pump = JSON.parse(readFileSync(join(root, 'fixtures/accounts.json'), 'utf8')) as { accounts: Record<string, FixtureAccount> };
  const sf = JSON.parse(readFileSync(join(root, 'fixtures/streamflow.json'), 'utf8')) as { accounts: Record<string, FixtureAccount> };
  const all = [...Object.values(pump.accounts), ...STREAMFLOW_ACCOUNTS.map((k) => sf.accounts[k]!)];
  return all.map((a) => {
    const data = Buffer.from(a.data, 'base64');
    const file = join(dir, `${a.address}.json`);
    const json = {
      pubkey: a.address,
      account: { lamports: a.lamports, data: [data.toString('base64'), 'base64'], owner: a.owner, executable: a.executable, rentEpoch: 0, space: data.length },
    };
    writeFileSync(file, JSON.stringify(json));
    return { address: a.address, file };
  });
}

export interface Validator {
  url: string;
  proc: ChildProcess;
  stop(): Promise<void>;
}

/**
 * Starts solana-test-validator on its own ports with a fresh ledger under `dir`, the real mainnet
 * pump, pump_amm, pump_fees and Streamflow binaries at their mainnet ids, devsale at its IDL
 * address, and the global/config accounts those programs read. Nothing here touches a public network.
 */
export async function startValidator(opts: { dir: string; root: string; devsaleId: string; devsaleSo: string; ports?: Ports }): Promise<Validator> {
  const ports = opts.ports ?? DEFAULT_PORTS;
  const accounts = writeAccountFiles(join(opts.dir, 'accounts'), opts.root);
  const programs: [string, string][] = [
    [PUMP.toBase58(), join(opts.root, `fixtures/programs/${PUMP.toBase58()}.so`)],
    [PUMP_AMM.toBase58(), join(opts.root, `fixtures/programs/${PUMP_AMM.toBase58()}.so`)],
    [PUMP_FEES.toBase58(), join(opts.root, `fixtures/programs/${PUMP_FEES.toBase58()}.so`)],
    [STREAMFLOW.toBase58(), join(opts.root, 'fixtures/programs/streamflow.so')],
  ];
  const args = [
    '--reset',
    '--quiet',
    '--ledger', join(opts.dir, 'ledger'),
    '--bind-address', '127.0.0.1',
    '--rpc-port', String(ports.rpc),
    '--faucet-port', String(ports.faucet),
    '--gossip-port', String(ports.gossip),
    '--dynamic-port-range', `${ports.dynamic[0]}-${ports.dynamic[1]}`,
    ...programs.flatMap(([id, so]) => ['--bpf-program', id, so]),
    // devsale goes through the upgradeable loader, as it will on mainnet (no upgrade authority here).
    '--upgradeable-program', opts.devsaleId, opts.devsaleSo, 'none',
    ...accounts.flatMap((a) => ['--account', a.address, a.file]),
  ];
  const log = join(opts.dir, 'validator.log');
  const proc = spawn('solana-test-validator', args, { stdio: ['ignore', 'pipe', 'pipe'], detached: false });
  const chunks: Buffer[] = [];
  proc.stdout?.on('data', (b: Buffer) => chunks.push(b));
  proc.stderr?.on('data', (b: Buffer) => chunks.push(b));
  const flush = () => writeFileSync(log, Buffer.concat(chunks));
  const url = `http://127.0.0.1:${ports.rpc}`;
  const conn = new Connection(url, 'confirmed');
  let exited: number | null = null;
  proc.on('exit', (code) => {
    exited = code ?? -1;
    flush();
  });
  const deadline = Date.now() + 90_000;
  for (;;) {
    if (exited !== null) throw new Error(`solana-test-validator exited with ${exited}; see ${log}`);
    try {
      if ((await conn.getSlot()) > 1) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) {
      proc.kill('SIGKILL');
      throw new Error(`solana-test-validator did not come up on ${url}; see ${log}`);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return {
    url,
    proc,
    async stop() {
      if (exited !== null) return;
      const done = new Promise<void>((r) => proc.once('exit', () => r()));
      proc.kill('SIGTERM');
      const t = setTimeout(() => proc.kill('SIGKILL'), 5000);
      await done;
      clearTimeout(t);
    },
  };
}
