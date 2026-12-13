# devsale server

Indexer and read API for devsale. It reads Solana mainnet only. It never signs or sends a transaction.

Node 22, TypeScript, Hono, SQLite (`node:sqlite`, no native build).

## Run

```
pnpm install
pnpm --filter @devsale/server dev        # tsx watch
pnpm --filter @devsale/server build && pnpm --filter @devsale/server start
pnpm --filter @devsale/server test       # vitest, offline (recorded mainnet fixtures)
LIVE=1 pnpm --filter @devsale/server test:live   # read-only smoke test against mainnet
```

Docker (build from the repository root, image runs as a non-root user, data in the `/data` volume):

```
docker build -f server/Dockerfile -t devsale-server .
docker run -p 4800:4800 -v devsale-data:/data -e RPC_SOLANA_URL=... devsale-server
```

Put it behind the site's reverse proxy, and set `TRUST_PROXY=1` so the wallet endpoints rate-limit per client address.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `RPC_SOLANA_URL` | public mainnet endpoint | Solana RPC. Comma-separated list allowed (calls rotate, failures move to the next). Never logged, never returned by the API. |
| `RPC_RPS` | `50` | One process-wide token bucket shared by the indexer and the API. Without `RPC_SOLANA_URL` it is forced to `5`. |
| `DEVSALE_PROGRAM_ID` | `address` in `src/idl/devsale.json` | The deployed devsale program. Without a program id the API runs but lists nothing. |
| `PORT` | `4800` | HTTP port. |
| `HOST` | `127.0.0.1` | Address to listen on. Set `0.0.0.0` only when nothing local fronts the server. |
| `DATA_DIR` | `.data` (`/data` in Docker) | Where `devsale.sqlite` lives. |
| `MAX_BACKFILL_TX` | `150000` | Per address (bonding curve, pool) cap on historical transactions read for a coin's all-time fees. |
| `FEE_CONCURRENCY` | `12` | Parallel `getTransaction` calls per coin while backfilling. |
| `CORS_ORIGIN` | `*` | CORS origin for `/api/*`. |
| `TRUST_PROXY` | off | `1` trusts `x-forwarded-for` for the per-client limit. |
| `INDEXER` | on | `0` serves the API from the existing database and starts no background loops. |
| `DEVSALE_TOKEN_MINT` | none | The $devsale mint once it exists; `/api/token` reads its supply from chain. |
| `DEMO_LISTINGS` | on | `0` turns off the sample listings. Otherwise six demo listings (marked `demo: true`) follow the real ones until five real listings are open; then they retire for good (kv `demo:retired`). |
| `SOL_USD` | none | A fixed SOL price instead of the price sources. Only for local runs (`pnpm e2e:local` sets it); never set it in production. |

What the founder must supply: the MCE Solana endpoint in `RPC_SOLANA_URL` (the public endpoint has a small data allowance and returns HTTP 413 once it is used up, so it only suits a quick test), and the deployed program id once the program is on mainnet (`DEVSALE_PROGRAM_ID`, or republish the IDL with its `address`). The indexer needs `getProgramAccounts` (our program, Streamflow and pump) and full transaction history (`getSignaturesForAddress` and `getTransaction` back to a coin's start).

## What the indexer does

- Program state: `getProgramAccounts` on the devsale program every 5 seconds (confirmed) rebuilds listings and bids. A bid counts for a listing only while its `listing_nonce` and `share_bps` equal the live listing's and, for a lock, the lock still holds at least the bid's `lock_remaining` (the program refuses to accept it otherwise).
- Sales: new signatures of the program are read every 8 seconds; each `Sold` event becomes a row in `sold`, with a snapshot of the coin's 30-day fees.
- Coin state: for every listed fee coin, once a minute, the bonding curve, the sharing config, the mint (Token-2022 metadata or Metaplex), and for a graduated coin the pool and its two token accounts. The creator rate is taken from the on-chain fee configs: bonding curve flat bps from pump's fee config, PumpSwap tier chosen by market cap `(pool quote + virtual quote) * supply / pool base`.
- Creator fees: for each listed fee coin the bonding curve address and the canonical PumpSwap pool address are walked with `getSignaturesForAddress`; each transaction's pump `TradeEvent.creator_fee` or pump_amm `BuyEvent`/`SellEvent.coin_creator_fee` is summed into hourly buckets. The first pass takes the newest 1000 signatures, then goes backwards one page per visit (so one big coin cannot starve the others) until the start of the coin or `MAX_BACKFILL_TX`. When the cap is hit, `allTimePartialSince` says from when the all-time figure counts. New trades are read forward from the last processed signature. Cursors and buckets are committed together, so a crash never double counts.
- Prices: SOL/USD from Coinbase, then CoinGecko, then Jupiter (one-minute cache, last good value served as `stale` if all fail). Lock values use Jupiter token prices with a DexScreener fallback.

Fees that were paid in a non-SOL quote asset (pump now has quote mints) are not counted; such coins are marked not listable.

## API

All lamport amounts are strings. A `Money` is `{ "lamports": "1500000000", "usd": 90 }`; `usd` is `null` only if no SOL price has ever been available. Times are unix seconds. Errors are `{ "error": "<code>" }` with status 400 (`bad_pubkey`), 404 (`not_found`), 429 (`rate_limited`), 502 (`rpc_unavailable`).

- `GET /api/stats`: `{ listings, waitingInBids: Money, soldThisWeek, paidOutThisWeek: Money (seller proceeds), volumeThisWeek: Money }`. Bids count only while valid for a live listing.
- `GET /api/listings?type=fee|lock&stage=curve|grad&emin=&emax=&q=&sort=&page=`: `{ items, total, page, pageSize: 12, facets }`.
  - `emin`/`emax` are SOL of the 30-day fees the sold share earned (decimals allowed, e.g. `emin=0.5`); they apply to fee listings only, as in the concept.
  - `q` matches the symbol or name (a leading `$` is ignored) or the start of the asset address.
  - `sort` is `key:dir` with key `earned`, `bid`, `bids`, `unlock` or `new`. `new:asc` is newest first. Listings without the key sort last.
  - `facets` is `{ type: {"":n, fee:n, lock:n}, stage: {"":n, curve:n, grad:n} }`, each counted with every other filter applied.
  - Item: `kind, asset, listing (PDA), seller, shareBps, createdAt, name, symbol, uri, stage, earned30d: Money, earned30dComplete, creatorFeeBps, ratePerTradeBps, lock, bids: { count, highest: Money }`. For fees `lock` is `null`; for locks the fee fields are `null` and `lock` is `{ mint, decimals, remaining, amount, start, end, cliff, cliffAmount, period, amountPerPeriod, deposited, withdrawn, sender, streamName, worthUsd, flags }`.
- `GET /api/listings/:asset`: `{ listing, bids, solUsd, ... }`. A demo listing answers with `demo: true` (also on `listing`) and sample bids; once demos retire it is a 404.
  - `bids`: valid bids, highest first: `{ address, bidder, amount: Money, shareBps, lockRemaining, createdAt, updatedAt }`.
  - fees add `history` (30 UTC days, oldest first, `{ day, ts, lamports, usd, total: Money }` for the sold share, `total` for the whole creator fee), `kpis` (`d1`, `d30`, `all`, for the sold share), `totalKpis` (same for the whole creator fee), `ratePerTradeBps` (buyer's part of each trade, e.g. 66.5 for 70% of 95), `creatorFeeBps`, `stage`, `marketCapLamports`, `allTimePartialSince`, `sync: { state: pending|syncing|ready, window30dComplete, allTimeComplete, coveredSince, trades }`.
  - locks add `lock` (as above).
  - `d1` is the last 24 hourly buckets, so it can be off by under an hour. USD uses the current SOL price.
- `GET /api/sold?page=`: `{ items, total, page, pageSize }`, newest first, item `{ listing, kind, asset, name, symbol, seller, buyer, shareBps, price, fee, sellerReceived, earned30d, signature, soldAt }`.
- `GET /api/wallet/:pubkey/coins`: pump coins the wallet created: `{ wallet, items: [{ mint, name, symbol, uri, stage, rateBps, earned30d, listable, reason, reasonText }], truncated, unresolved }`.
  - How: two `getProgramAccounts` calls on the pump program with memcmp filters on the BondingCurve discriminator and `creator` (offset 49) or `tax_exempt_creator` (offset 174, the holder-reward coins), and one on pump_fees for SharingConfigs whose `admin` (offset 43) is the wallet (a coin with a config has the config as its curve creator); then one `getTokenAccountsByOwner` (32-byte slice) per curve to learn the mint, cached forever; then batched `getMultipleAccounts` for sharing configs, mints, metadata, canonical pools and, for graduated coins, the pool reserves. At most 150 newest coins per wallet (`truncated`), results cached for 20 seconds.
  - `rateBps`: the whole creator fee in bps of trade volume at the coin's stage (null if the fee configs cannot be read). `earned30d`: a `Money` once the indexer follows the coin (from its listing on), otherwise null.
  - `reason` mirrors the program's `list_fee` checks, in this order: `holder_reward`, `cashback_coin`, `creator_fee_editable`, `quote_not_sol`, `already_listed`, `fee_split_set` (admin revoked), `not_sharing_admin`, `fee_sharing_paused` (config not active), `not_creator`, and for graduated coins `pool_missing`, `cashback_coin` / `creator_fee_editable` (pool flags), `pool_creator_mismatch`; otherwise `listable`.
- `GET /api/wallet/:pubkey/locks`: Streamflow locks the wallet receives: `{ wallet, items: [{ contract, mint, name, symbol, uri, decimals, remaining, deposited, withdrawn, start, end, cliff, streamName, sender, worthUsd, listable, reason, reasonText }], truncated }`.
  - How: one `getProgramAccounts` with `dataSize 1104` and memcmp on the recipient at offset 113.
  - `reason`: `listable`, `already_listed`, `closed`, `canceled`, `nothing_locked`, `not_transferable`, `sender_can_cancel`, `sender_can_transfer`, `auto_withdraw`, `pausable`, `rate_updatable`, `pda_lock`, `token_2022`, `unknown_mint` (the program's `list_lock` checks).
- `GET /api/wallet/:pubkey/bids`: every bid of the wallet, `{ wallet, items: [{ address, listing, asset, kind, name, symbol, amount, shareBps, createdAt, updatedAt, status }] }`, with `status` `open`, `stale_terms` (listing was relisted at other terms), `lock_dropped` (the lock holds less than the bid expects) or `listing_gone`. The site uses it to offer a withdrawal whatever the listing's state; `listing` is the listing PDA, which outlives the listing account.
- `GET /api/token`: the $devsale page, `{ address, boughtBack, salesCount, burnedTokens, burnedPct, supply, lastBuyback, lastSale, recent }`. Before `DEVSALE_TOKEN_MINT` is set, `address`, `supply` and the burn figures are null. Buybacks are not indexed yet, so `boughtBack` and `lastBuyback` are null and `recent` is empty; the site shows "—".
- `GET /api/price`: `{ solUsd, at, source, stale }`.
- `GET /api/health`: indexer timestamps, `feeBacklog` (coins still backfilling), last error, RPC call and failure counters. It never contains an endpoint URL.

The two wallet endpoints are limited to 40 requests a minute per client address.
