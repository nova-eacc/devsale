import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { Store } from './db.js';
import { programIdFrom } from './devsale.js';
import { Indexer } from './indexer.js';
import { FixedPriceFeed, PriceFeed } from './price.js';
import { TokenBucket } from './rate.js';
import { Rpc } from './rpc.js';
import { join } from 'node:path';

const config = loadConfig();
const store = new Store(join(config.dataDir, 'devsale.sqlite'));
const rpc = new Rpc({ urls: config.rpcUrls, bucket: new TokenBucket(config.rpcRps) });
const price = config.solUsdFixed ? new FixedPriceFeed(config.solUsdFixed) : new PriceFeed();
const cached = store.getKv('price:sol');
if (cached) {
  const p = JSON.parse(cached) as { usd: number; at: number };
  price.restore(p.usd, p.at);
}
const indexer = new Indexer(rpc, store, price, config, programIdFrom(config.programId));
if (config.indexer) indexer.start();

const app = createApp({ store, rpc, price, config, state: () => indexer.state });
const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`devsale server listening on ${config.host}:${info.port} (rpc: ${config.usingPublicRpc ? 'public endpoint' : `${config.rpcUrls.length} configured`}, ${config.rpcRps} rps)`);
  if (!indexer.state.programId) console.log('no program id configured: set DEVSALE_PROGRAM_ID or publish idl/devsale.json with an address');
});

const shutdown = () => {
  indexer.stop();
  server.close(() => {
    store.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
