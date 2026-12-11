import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { Connection, PublicKey } from '@solana/web3.js';

/**
 * The real stack, started by `pnpm e2e:local`: a local validator with the mainnet pump, pump_amm,
 * pump_fees and Streamflow binaries and devsale, the server indexing it, and this site built with
 * the test wallet. Every assertion about money reads the chain, not the API.
 */

type Seed = {
  rpc: string;
  wallets: Record<'seller' | 'bidder' | 'bidder2' | 'trader' | 'sender', { address: string; seed: string }>;
  coins: { curve: string; grad: string; holderReward: string; cashback: string | null; cashbackError: string | null };
  locks: { safe: string; cancelable: string; notTransferable: string; pausable: string | null };
  lockAmount: string;
};

const seed = JSON.parse(readFileSync(process.env.E2E_SEED!, 'utf8')) as Seed;
const conn = new Connection(seed.rpc, 'confirmed');
const SHOTS = process.env.E2E_SHOTS || '';
const PROGRAM = new PublicKey(JSON.parse(readFileSync(join(process.env.E2E_ROOT!, 'idl/devsale.json'), 'utf8')).address);
const PUMP_FEES = new PublicKey('pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ');
const SELLER = seed.wallets.seller.address;
const BIDDER = seed.wallets.bidder.address;

const FEE_RECIPIENT = new PublicKey('FeeRecipientPLACEHoLDER11111111111111111111');
const pda = (seeds: Buffer[], program: PublicKey) => PublicKey.findProgramAddressSync(seeds, program)[0];
const listingPda = (asset: string) => pda([Buffer.from('listing'), new PublicKey(asset).toBuffer()], PROGRAM);
const bidPda = (asset: string, bidder: string) => pda([Buffer.from('bid'), listingPda(asset).toBuffer(), new PublicKey(bidder).toBuffer()], PROGRAM);

async function sharingConfig(mint: string) {
  const a = await conn.getAccountInfo(pda([Buffer.from('sharing-config'), new PublicKey(mint).toBuffer()], PUMP_FEES), 'confirmed');
  if (!a) return null;
  const d = Buffer.from(a.data);
  let o = 8 + 3 + 32;
  const admin = new PublicKey(d.subarray(o, o + 32)).toBase58();
  o += 32;
  const adminRevoked = d[o] === 1;
  o += 1;
  const n = d.readUInt32LE(o);
  o += 4;
  const shareholders = Array.from({ length: n }, (_, i) => ({
    address: new PublicKey(d.subarray(o + i * 34, o + i * 34 + 32)).toBase58(),
    bps: d.readUInt16LE(o + i * 34 + 32),
  }));
  return { admin, adminRevoked, shareholders, lamports: a.lamports };
}

async function lockRecipient(contract: string) {
  const a = await conn.getAccountInfo(new PublicKey(contract), 'confirmed');
  return new PublicKey(a!.data.subarray(113, 145)).toBase58();
}

async function as(browser: Browser, who: keyof Seed['wallets']): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript((s) => localStorage.setItem('devsale:e2e-seed', s), seed.wallets[who].seed);
  return ctx.newPage();
}

async function connect(page: Page) {
  await page.getByTestId('connect').click();
  await expect(page.getByTestId('wallet-button')).toBeVisible();
}

/**
 * Opens a listing and connects the page's wallet (a navigation drops the session). Waits for the
 * indexer: the listing page reloads itself every few seconds until the listing is in the API.
 */
async function openListing(page: Page, asset: string, heading: RegExp, kind: 'coin' | 'lock' = 'coin') {
  await page.goto(`/${kind}/${asset}`);
  await connect(page);
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(heading, { timeout: 45_000 });
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(SHOTS, `${name}-1280.png`), fullPage: true });
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(SHOTS, `${name}-390.png`), fullPage: true });
  await page.setViewportSize(size);
}

test('real stack: list, bid, accept, sold, fees paid; lock sale; withdraw after delist; unlistable assets', async ({ browser }) => {
  const seller = await as(browser, 'seller');
  const bidder = await as(browser, 'bidder');

  await test.step('sell page: real coins and locks, with the program refusals shown as not listable', async () => {
    await seller.goto('/sell');
    await connect(seller);
    await expect(seller.locator('label', { hasText: '$CURVE' })).toHaveAttribute('data-testid', 'coin-row');
    await expect(seller.locator('label', { hasText: '$HOLDR' })).toContainText('holder-reward coins cannot split their creator fees');
    await expect(seller.locator('label', { hasText: '$GRAD' })).toContainText('already listed on devsale');
    if (seed.coins.cashback) await expect(seller.locator('label', { hasText: '$CASHB' })).toContainText('cashback coins pay their creator fee to traders');
    await seller.getByRole('button', { name: 'a lock' }).click();
    await expect(seller.getByTestId('lock-row')).toHaveCount(1);
    const refused = seller.getByTestId('lock-row-disabled');
    await expect(refused).toHaveCount(seed.locks.pausable ? 3 : 2);
    await expect(refused.filter({ hasText: 'the sender can cancel this lock' })).toHaveCount(1);
    await expect(refused.filter({ hasText: 'the recipient cannot transfer this lock' })).toHaveCount(1);
    if (seed.locks.pausable) await expect(refused.filter({ hasText: 'the sender can pause this lock' })).toHaveCount(1);
    await seller.getByRole('button', { name: 'creator fees' }).click();
  });

  await test.step('the seller lists 70% of $CURVE', async () => {
    await seller.locator('label', { hasText: '$CURVE' }).click();
    await seller.locator('#pcto').fill('70');
    const sign = seller.getByTestId('sign-list');
    await expect(sign).toHaveText('sign & list 70% of $curve');
    await expect(sign).toBeEnabled();
    await shot(seller, 'sell');
    await sign.click();
    await expect(seller.getByTestId('listed')).toContainText('$curve is listed');
    const listing = await conn.getAccountInfo(listingPda(seed.coins.curve), 'confirmed');
    expect(listing?.owner.equals(PROGRAM)).toBe(true);
  });

  await test.step('a bidder places, then raises a bid', async () => {
    await openListing(bidder, seed.coins.curve, /\$CURVE/);
    await bidder.locator('#bid').fill('0.1');
    await expect(bidder.getByTestId('bid-sol')).toHaveText('≈ $20 at $200.00 per sol');
    await bidder.getByTestId('place-bid').click();
    await expect(bidder.getByTestId('send-done')).toHaveText('bid placed.');
    await expect(bidder.getByTestId('my-bid')).toContainText('0.1 sol');
    await bidder.locator('#bid').fill('0.15');
    await bidder.getByTestId('update-bid').click();
    await expect(bidder.getByTestId('send-done')).toHaveText('bid saved.');
    await expect(bidder.getByTestId('my-bid')).toContainText('0.15 sol');
    const bid = await conn.getAccountInfo(bidPda(seed.coins.curve, BIDDER), 'confirmed');
    expect(bid!.data.readBigUInt64LE(8 + 64)).toBe(150_000_000n);
    // the indexer picks the raise up within one program poll; the market page itself refreshes every 30 s, so reload until it shows.
    await expect(async () => {
      await bidder.goto('/');
      await expect(bidder.locator('article[data-kind=fee]', { hasText: '$CURVE' })).toContainText('0.15 sol', { timeout: 4_000 });
    }).toPass({ timeout: 45_000 });
    await shot(bidder, 'market');
    await openListing(bidder, seed.coins.curve, /\$CURVE/);
    await expect(bidder.getByTestId('bid-row-me')).toContainText('0.15 sol');
    await shot(bidder, 'listing-fee');
  });

  await test.step('the seller accepts; pump_fees now pays the bidder 70% and the seller 30%, admin revoked', async () => {
    await openListing(seller, seed.coins.curve, /\$CURVE/);
    const row = seller.getByTestId('bid-row').filter({ hasText: '0.15 sol' });
    await expect(row).toHaveCount(1);
    await row.getByTestId('accept').click();
    await expect(seller.getByTestId('accept-split')).toContainText('you receive 0.135 sol · fee 0.015 sol');
    const sellerBefore = await conn.getBalance(new PublicKey(SELLER), 'confirmed');
    const listingRent = (await conn.getAccountInfo(listingPda(seed.coins.curve), 'confirmed'))!.lamports;
    const feeBefore = await conn.getBalance(FEE_RECIPIENT, 'confirmed');
    expect(await sharingConfig(seed.coins.curve)).toBeNull();
    await seller.getByTestId('confirm-accept').click();
    await expect(seller.locator('.empty')).toContainText('this listing is closed', { timeout: 45_000 });
    const cfg = await sharingConfig(seed.coins.curve);
    expect(cfg).not.toBeNull();
    expect(cfg!.adminRevoked).toBe(true);
    expect(cfg!.shareholders).toEqual([{ address: BIDDER, bps: 7000 }, { address: SELLER, bps: 3000 }]);
    expect(await conn.getAccountInfo(bidPda(seed.coins.curve, BIDDER), 'confirmed')).toBeNull();
    const sellerAfter = await conn.getBalance(new PublicKey(SELLER), 'confirmed');
    // 0.15 sol bid: 0.135 to the seller, the listing's rent back, the new SharingConfig's rent paid by the seller, one signature fee.
    const expected = 135_000_000 + listingRent - cfg!.lamports;
    expect(Math.abs(sellerAfter - sellerBefore - expected)).toBeLessThan(100_000);
    expect((await conn.getBalance(FEE_RECIPIENT, 'confirmed')) - feeBefore).toBe(15_000_000);
  });

  await test.step('the sale shows on /sold', async () => {
    await bidder.goto('/sold');
    await expect(bidder.getByTestId('sold').locator('tbody tr').filter({ hasText: '$CURVE' })).toContainText('0.15 sol', { timeout: 45_000 });
    await shot(bidder, 'sold');
  });

  await test.step('a trade, then distribute_creator_fees, pays the buyer straight from pump', async () => {
    const out = execFileSync(join(process.env.E2E_ROOT!, 'node_modules/.bin/tsx'), ['scripts/e2e-local/act.ts', 'trade-distribute', seed.coins.curve, BIDDER, SELLER], {
      cwd: process.env.E2E_ROOT,
      env: { ...process.env },
      encoding: 'utf8',
    });
    const r = JSON.parse(out.trim().split('\n').pop()!) as { before: Record<string, number>; after: Record<string, number>; vaultBeforeDistribute: number };
    const toBidder = r.after[BIDDER]! - r.before[BIDDER]!;
    const toSeller = r.after[SELLER]! - r.before[SELLER]!;
    expect(toBidder).toBeGreaterThan(0);
    expect(toSeller).toBeGreaterThan(0);
    expect(Math.abs(toBidder * 3 - toSeller * 7)).toBeLessThanOrEqual(10);
  });

  let lockSymbol = '';
  await test.step('the seller lists the safe Streamflow lock; the bidder bids on it', async () => {
    await seller.goto('/sell');
    await connect(seller);
    await seller.getByRole('button', { name: 'a lock' }).click();
    const sign = seller.getByTestId('sign-list');
    await expect(sign).toBeEnabled();
    lockSymbol = ((await sign.textContent()) ?? '').match(/\$(\w+) lock/)?.[1] ?? '';
    await sign.click();
    await expect(seller.getByTestId('listed')).toContainText('lock is listed');
    await openListing(bidder, seed.locks.safe, /lock/, 'lock');
    await bidder.locator('#bid').fill('0.075');
    await bidder.getByTestId('place-bid').click();
    await expect(bidder.getByTestId('send-done')).toHaveText('bid placed.');
    const bid = await conn.getAccountInfo(bidPda(seed.locks.safe, BIDDER), 'confirmed');
    expect(bid!.data.readBigUInt64LE(8 + 32 + 32 + 8 + 8 + 2)).toBe(BigInt(seed.lockAmount));
    await expect(bidder.getByTestId('my-bid')).toContainText('0.075 sol');
    await shot(bidder, 'listing-lock');
  });

  await test.step('the seller accepts the lock bid; the bidder is now the lock recipient', async () => {
    await openListing(seller, seed.locks.safe, /lock/, 'lock');
    await seller.getByTestId('bid-row').filter({ hasText: '0.075 sol' }).getByTestId('accept').click();
    await seller.getByTestId('confirm-accept').click();
    await expect(seller.locator('.empty')).toContainText('this listing is closed', { timeout: 45_000 });
    expect(await lockRecipient(seed.locks.safe)).toBe(BIDDER);
    await bidder.goto('/sold');
    await expect(bidder.getByTestId('sold').locator('tbody tr').filter({ hasText: 'lock' })).toHaveCount(1, { timeout: 45_000 });
    expect(lockSymbol).not.toBe('');
  });

  await test.step('a bid on a delisted listing is withdrawn from the closed listing page', async () => {
    await openListing(bidder, seed.coins.grad, /\$GRAD/);
    await bidder.locator('#bid').fill('0.125');
    await bidder.getByTestId('place-bid').click();
    await expect(bidder.getByTestId('send-done')).toHaveText('bid placed.');
    const escrow = bidPda(seed.coins.grad, BIDDER);
    expect(await conn.getAccountInfo(escrow, 'confirmed')).not.toBeNull();

    await openListing(seller, seed.coins.grad, /\$GRAD/);
    await seller.getByTestId('delist').click();
    await expect(seller.locator('.empty')).toContainText('this listing is closed', { timeout: 45_000 });
    expect(await conn.getAccountInfo(listingPda(seed.coins.grad), 'confirmed')).toBeNull();

    await bidder.goto(`/coin/${seed.coins.grad}`);
    await connect(bidder);
    await expect(bidder.locator('.empty')).toContainText('this listing is closed');
    await expect(bidder.getByTestId('my-bid')).toContainText('0.125 sol', { timeout: 45_000 });
    await shot(bidder, 'closed-with-bid');
    const before = await conn.getBalance(new PublicKey(BIDDER), 'confirmed');
    await bidder.getByTestId('withdraw-bid').click();
    await expect(bidder.getByTestId('send-done')).toContainText('bid withdrawn');
    expect(await conn.getAccountInfo(escrow, 'confirmed')).toBeNull();
    expect((await conn.getBalance(new PublicKey(BIDDER), 'confirmed')) - before).toBeGreaterThan(120_000_000);
  });

  await test.step('token page shows its empty state', async () => {
    await bidder.goto('/devsale');
    await expect(bidder.getByRole('heading', { level: 2 })).toHaveText('$devsale');
    await expect(bidder.getByTestId('token-address')).toHaveText('announced at launch');
    await shot(bidder, 'token');
    await bidder.goto('/');
    await shot(bidder, 'market-after');
  });
});
