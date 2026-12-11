import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const out = join(here, '..', 'src', 'idl');
mkdirSync(out, { recursive: true });

type Ty = unknown;
interface Idl {
  address?: string;
  accounts?: { name: string; discriminator: number[] }[];
  events?: { name: string; discriminator: number[] }[];
  types: { name: string; type: unknown }[];
}

function refs(t: Ty, acc: Set<string>) {
  if (!t || typeof t !== 'object') return;
  const o = t as Record<string, unknown>;
  if (o.defined) acc.add(typeof o.defined === 'string' ? o.defined : (o.defined as { name: string }).name);
  for (const v of Object.values(o)) refs(v, acc);
}

function slim(src: string, name: string, keep: string[]) {
  const idl = JSON.parse(readFileSync(src, 'utf8')) as Idl;
  const need = new Set(keep);
  const queue = [...keep];
  while (queue.length) {
    const n = queue.pop()!;
    const def = idl.types.find((t) => t.name === n);
    if (!def) continue;
    const found = new Set<string>();
    refs(def.type, found);
    for (const f of found) if (!need.has(f)) (need.add(f), queue.push(f));
  }
  const res = {
    address: idl.address,
    accounts: (idl.accounts ?? []).filter((a) => need.has(a.name)),
    events: (idl.events ?? []).filter((a) => need.has(a.name)),
    types: idl.types.filter((t) => need.has(t.name)),
  };
  writeFileSync(join(out, `${name}.json`), JSON.stringify(res));
  console.log(name, res.accounts.length, 'accounts', res.events.length, 'events', res.types.length, 'types');
}

slim(join(root, 'fixtures/idl/pump.json'), 'pump', ['BondingCurve', 'TradeEvent']);
slim(join(root, 'fixtures/idl/pump_amm.json'), 'pump_amm', ['Pool', 'BuyEvent', 'SellEvent']);
slim(join(root, 'fixtures/idl/pump_fees.json'), 'pump_fees', ['FeeConfig', 'SharingConfig']);

const devsale = join(root, 'idl/devsale.json');
if (existsSync(devsale)) {
  writeFileSync(join(out, 'devsale.json'), readFileSync(devsale));
  console.log('devsale idl copied');
} else console.log('idl/devsale.json not present yet');
