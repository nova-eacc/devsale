import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createWriteStream, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { seed } from './seed.ts';
import { startValidator, type Validator } from './validator.ts';

/**
 * `pnpm e2e:local`: the whole stack on a local validator, never a public network.
 * validator (real pump, pump_amm, pump_fees, Streamflow and devsale binaries) -> seed through real
 * instructions -> server (indexer on) -> web (production build, test wallet) -> Playwright -> teardown.
 * Set E2E_SHOTS=1 to also write 1280 and 390 px screenshots to a fresh temporary directory.
 */
const root = resolve(import.meta.dirname, '../..');
const idl = JSON.parse(readFileSync(join(root, 'idl/devsale.json'), 'utf8')) as { address: string };
const work = mkdtempSync(join(tmpdir(), 'devsale-e2e-local-'));
const shots = process.env.E2E_SHOTS === '1' ? mkdtempSync(join(tmpdir(), 'devsale-shots-')) : '';
const API_PORT = Number(process.env.E2E_API_PORT ?? 14800);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 14700);
const SOL_USD = '200';
const DIST = '.next-e2e-local';

const children: ChildProcess[] = [];
let validator: Validator | null = null;

const log = (s: string) => console.log(`[e2e:local] ${s}`);

/** A clean environment: nothing from the caller's RPC, wallet or site configuration leaks into the run. */
function cleanEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const keep = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'SHELL', 'USER', 'NODE_OPTIONS', 'PLAYWRIGHT_BROWSERS_PATH'];
  const env: NodeJS.ProcessEnv = {};
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k];
  return { ...env, ...extra };
}

function start(name: string, cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): ChildProcess {
  const out = createWriteStream(join(work, `${name}.log`));
  const p = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  p.stdout?.pipe(out);
  p.stderr?.pipe(out);
  children.push(p);
  return p;
}

function run(name: string, cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  log(`${name}…`);
  const r = spawnSync(cmd, args, { cwd, env, stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`${name} failed with ${r.status}`);
}

async function waitFor(url: string, ms: number, label: string) {
  const deadline = Date.now() + ms;
  for (;;) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`${label} did not answer at ${url}; logs in ${work}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function teardown(keepLogs: boolean) {
  for (const p of children.reverse()) {
    if (p.exitCode !== null || !p.pid) continue;
    try {
      process.kill(-p.pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
  }
  await new Promise((r) => setTimeout(r, 1500));
  for (const p of children) {
    if (p.exitCode === null && p.pid) {
      try {
        process.kill(-p.pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
    }
  }
  await validator?.stop();
  rmSync(join(root, 'web', DIST), { recursive: true, force: true });
  if (keepLogs) log(`logs kept in ${work}`);
  else rmSync(work, { recursive: true, force: true });
}

let failed = false;
const onSignal = () => {
  void teardown(true).then(() => process.exit(130));
};
process.on('SIGINT', onSignal);
process.on('SIGTERM', onSignal);

try {
  log(`work dir ${work}`);
  // anchor 1.2 builds SBPF v3 by default; neither this validator's loader nor mainnet (feature BUwGLe… inactive) runs v3, so the
  // local stack gets the same source, same placeholder feature, built for the default v0 target into the work dir.
  run('build devsale (sbpf v0)', 'cargo', ['build-sbf', '--manifest-path', 'programs/devsale/Cargo.toml', '--features', 'placeholder-fee-recipient', '--sbf-out-dir', join(work, 'program')], root, process.env);
  validator = await startValidator({ dir: work, root, devsaleId: idl.address, devsaleSo: join(work, 'program/devsale.so') });
  log(`validator up at ${validator.url}`);
  const seedFile = join(work, 'seed.json');
  const s = await seed(validator.url, seedFile, (m) => log(m));

  start('server', join(root, 'server/node_modules/.bin/tsx'), ['src/main.ts'], join(root, 'server'), cleanEnv({
    RPC_SOLANA_URL: validator.url,
    RPC_RPS: '200',
    DEVSALE_PROGRAM_ID: idl.address,
    PORT: String(API_PORT),
    DATA_DIR: join(work, 'data'),
    SOL_USD,
    INDEXER: '1',
  }));
  await waitFor(`http://127.0.0.1:${API_PORT}/api/health`, 60_000, 'server');
  log(`server up on :${API_PORT}`);

  const webEnv = cleanEnv({
    NEXT_DIST_DIR: DIST,
    NEXT_PUBLIC_API_URL: `http://127.0.0.1:${API_PORT}`,
    NEXT_PUBLIC_RPC_URL: validator.url,
    NEXT_PUBLIC_PROGRAM_ID: idl.address,
    NEXT_PUBLIC_E2E: '1',
    NEXT_PUBLIC_MOCK: '0',
    NEXT_TELEMETRY_DISABLED: '1',
  });
  run('web build (local e2e flavour, separate dist dir)', join(root, 'web/node_modules/.bin/next'), ['build'], join(root, 'web'), webEnv);
  start('web', join(root, 'web/node_modules/.bin/next'), ['start', '-p', String(WEB_PORT), '-H', '127.0.0.1'], join(root, 'web'), webEnv);
  await waitFor(`http://127.0.0.1:${WEB_PORT}/`, 60_000, 'web');
  log(`web up on :${WEB_PORT}`);

  run('playwright (real stack)', join(root, 'web/node_modules/.bin/playwright'), ['test', '-c', 'playwright.local.config.ts'], join(root, 'web'), cleanEnv({
    E2E_SEED: seedFile,
    E2E_ROOT: root,
    E2E_BASE_URL: `http://127.0.0.1:${WEB_PORT}`,
    E2E_API_URL: `http://127.0.0.1:${API_PORT}`,
    E2E_SHOTS: shots,
  }));
  log(`passed: seller ${s.wallets.seller.address}, bidder ${s.wallets.bidder.address}`);
  if (shots) log(`screenshots in ${shots}`);
} catch (e) {
  failed = true;
  console.error(`[e2e:local] FAILED: ${(e as Error).message}`);
} finally {
  await teardown(failed);
  process.exit(failed ? 1 : 0);
}
