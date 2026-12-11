import { expect, test, type Page } from '@playwright/test';

async function connect(page: Page) {
  await page.getByTestId('connect').click();
  await expect(page.getByTestId('wallet-button')).toBeVisible();
}

async function openFirst(page: Page, kind: 'fee' | 'lock') {
  await page.goto('/');
  await page.locator(`article[data-kind=${kind}] .h a`).first().click();
  await expect(page).toHaveURL(kind === 'lock' ? /\/lock\// : /\/coin\//);
}

test.describe('pages', () => {
  test('fee listing page: kpis, chart, bids, bid panel, how it works', async ({ page }) => {
    await openFirst(page, 'fee');
    await expect(page.getByRole('heading', { level: 2 })).toContainText('$');
    await expect(page.locator('.panel', { hasText: 'fees this share earned' })).toContainText('last 24 hours');
    await expect(page.locator('.panel', { hasText: 'fees this share earned' })).toContainText('all time');
    await expect(page.getByTestId('fee-chart').locator('.recharts-bar-rectangle').first()).toBeVisible();
    await expect(page.getByTestId('fee-chart')).toContainText('today');
    await expect(page.locator('.panel', { hasText: 'bids' }).first()).toContainText('open until the bidder withdraws');
    await expect(page.locator('.share')).toContainText('you get');
    await expect(page.locator('.share')).toContainText('The split can be set only once');
    await expect(page.getByTestId('connect-to-bid')).toBeVisible();
    await expect(page.locator('.steps li')).toHaveCount(3);
  });

  test('lock listing page: lock panel and recipient wording', async ({ page }) => {
    await openFirst(page, 'lock');
    await expect(page.getByRole('heading', { level: 2 })).toContainText('lock');
    await expect(page.locator('.flowline')).toContainText('sender can cancel');
    await expect(page.locator('.flowline')).toContainText('recipient can transfer');
    await expect(page.locator('.share')).toContainText("becomes the lock's recipient");
    await expect(page.locator('.steps')).toContainText(/withdraw them on streamflow/i);
  });

  test('sell page asks for a wallet, then lists coins and locks', async ({ page }) => {
    await page.goto('/sell');
    await expect(page.getByRole('heading', { name: 'list your coin.' })).toBeVisible();
    await expect(page.locator('.empty')).toContainText('connect your wallet');
    await connect(page);
    await expect(page.getByTestId('coin-row')).toHaveCount(2);
    await expect(page.getByTestId('coin-row-disabled')).toContainText("can't list");
    await page.getByRole('button', { name: 'a lock' }).click();
    await expect(page.getByRole('heading', { name: 'list your lock.' })).toBeVisible();
    await expect(page.getByTestId('lock-row')).toHaveCount(1);
    await expect(page.getByTestId('lock-row-disabled')).toHaveCount(2);
    await expect(page.getByText('Accepting makes the buyer the lock')).toBeVisible();
  });

  test('sold page and $devsale page render', async ({ page }) => {
    await page.goto('/sold');
    await expect(page.getByTestId('sold').locator('tbody tr')).toHaveCount(12);
    await page.getByRole('button', { name: 'next page' }).click();
    await expect(page).toHaveURL(/page=2/);
    await page.goto('/devsale');
    await expect(page.getByRole('heading', { level: 2 })).toHaveText('$devsale');
    await expect(page.getByText('bought back so far')).toBeVisible();
    await expect(page.getByText('The token has no other role')).toBeVisible();
    await expect(page.getByTestId('token-address')).not.toBeEmpty();
    await expect(page.getByRole('link', { name: /pump\.fun/ }).first()).toBeVisible();
  });

  test('unknown listing shows the closed state and is kept out of search', async ({ page }) => {
    await page.goto('/coin/11111111111111111111111111111111');
    await expect(page.locator('.empty')).toContainText('this listing is closed');
    await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
  });

  test('a path that is not an address is a 404', async ({ page }) => {
    const res = await page.goto('/coin/not-a-mint');
    expect(res?.status()).toBe(404);
    await expect(page.locator('.empty')).toContainText('nothing here');
  });

  test('a lock opened under /coin moves to /lock, and the old /c path is gone', async ({ page }) => {
    await openFirst(page, 'lock');
    const contract = new URL(page.url()).pathname.split('/').pop()!;
    await page.goto(`/coin/${contract}`);
    await expect(page).toHaveURL(new RegExp(`/lock/${contract}$`));
    expect((await page.goto(`/c/${contract}`))?.status()).toBe(404);
  });

  test('a listing page is rendered on the server with its title, description and share card', async ({ page, request }) => {
    await openFirst(page, 'fee');
    const path = new URL(page.url()).pathname;
    const html = await (await request.get(path)).text();
    expect(html).toMatch(/<title>[^<]*creator fees for sale · devsale<\/title>/);
    expect(html).toContain('fees this share earned');
    expect(html).toMatch(/<meta name="description" content="[^"]*bid in sol on devsale/);
    expect(html).toMatch(new RegExp(`<link rel="canonical" href="https://devsale.fun${path}"`));
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image"');
    const og = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
    expect(og).toBeTruthy();
    const img = await request.get(new URL(og!).pathname + new URL(og!).search);
    expect(img.status()).toBe(200);
    expect(img.headers()['content-type']).toBe('image/png');
  });

  test('the copy icon copies an address and the arrow links to solscan', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openFirst(page, 'fee');
    const mint = new URL(page.url()).pathname.split('/').pop()!;
    const addr = page.locator('.dhead .addrc');
    await expect(addr.locator('.aext')).toHaveAttribute('href', `https://solscan.io/token/${mint}`);
    await addr.locator('.acopy').click();
    await expect(addr.locator('.acopy')).toHaveAttribute('data-copied', 'true');
    await expect(addr.locator('.acopied')).toHaveText('copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(mint);
  });
});

test.describe('bid flow', () => {
  test('place, update and withdraw a bid typed in sol, with a live dollar estimate', async ({ page }) => {
    await openFirst(page, 'fee');
    await connect(page);
    const place = page.getByTestId('place-bid');
    await expect(place).toBeDisabled();
    await page.locator('#bid').fill('7.5');
    await expect(page.getByTestId('bid-sol')).toHaveText('≈ $1,472 at $196.20 per sol');
    await expect(page.getByTestId('split')).toContainText('dev receives6.75 sol≈ $1,324');
    await expect(page.getByTestId('split')).toContainText('devsale fee (10%)0.75 sol≈ $147');
    await expect(place).toBeEnabled();
    await place.click();
    await expect(page.getByTestId('send-done')).toHaveText('bid placed.');
    await expect(page.getByTestId('my-bid')).toContainText('7.5 sol');
    await expect(page.getByTestId('my-bid')).toContainText('≈ $1,472');
    await expect(page.getByTestId('bid-row-me')).toContainText('you');
    await expect(page.getByTestId('bid-row-me')).toContainText('7.5 sol');

    await page.locator('#bid').fill('10,25');
    const update = page.getByTestId('update-bid');
    await expect(update).toBeEnabled();
    await update.click();
    await expect(page.getByTestId('send-done')).toHaveText('bid saved.');
    await expect(page.getByTestId('my-bid')).toContainText('10.25 sol');

    await page.getByTestId('withdraw-bid').click();
    await expect(page.getByTestId('send-done')).toContainText('bid withdrawn');
    await expect(page.getByTestId('my-bid')).toHaveCount(0);
    await expect(page.getByTestId('bid-row-me')).toHaveCount(0);
  });

  test('rejects amounts that are too low, junk, and more than the wallet holds', async ({ page }) => {
    await openFirst(page, 'fee');
    await connect(page);
    await page.locator('#bid').fill('0.005');
    await expect(page.getByTestId('bid-sol')).toContainText('minimum bid is 0.01 sol');
    await expect(page.getByTestId('place-bid')).toBeDisabled();
    await page.locator('#bid').fill('12x');
    await expect(page.getByTestId('bid-sol')).toContainText('not an amount');
    await page.locator('#bid').fill('1.0000000001');
    await expect(page.getByTestId('bid-sol')).toContainText('at most 9 decimals');
    await page.locator('#bid').fill('1000');
    await expect(page.getByTestId('send-error')).toHaveAttribute('data-kind', 'insufficient');
    await expect(page.getByTestId('place-bid')).toBeDisabled();
  });

  test('a wallet without signAndSend signs and the app sends through its own RPC', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('devsale:e2e-nosend', '1'));
    await openFirst(page, 'lock');
    await connect(page);
    await page.locator('#bid').fill('1.5');
    await page.getByTestId('place-bid').click();
    await expect(page.getByTestId('send-done')).toHaveText('bid placed.');
    await expect(page.getByTestId('my-bid')).toContainText('1.5 sol');
  });
});

test.describe('seller flows', () => {
  test('list a coin at 50%, accept a bid, see it sold', async ({ page }) => {
    await page.goto('/sell');
    await connect(page);
    await expect(page.getByTestId('coin-row')).toHaveCount(2);
    await page.locator('label', { hasText: '$GRANDMA' }).click();
    await page.getByRole('button', { name: '50%' }).click();
    await expect(page.getByTestId('share-line')).toHaveText(/^the buyer gets 0\.4\d% of every trade · you keep 0\.4\d%$/);
    const sign = page.getByTestId('sign-list');
    await expect(sign).toHaveText('sign & list 50% of $grandma');
    await expect(sign).toBeEnabled();
    await sign.click();
    await expect(page.getByTestId('listed')).toContainText('$grandma is live');
    await page.getByTestId('listed').getByRole('link', { name: 'open the listing' }).click();
    await expect(page).toHaveURL(/\/coin\//);
    await expect(page.getByTestId('delist')).toBeVisible();
    await expect(page.getByTestId('bid')).toHaveCount(0);

    const asset = new URL(page.url()).pathname.split('/').pop()!;
    await page.evaluate((a) => (window as unknown as { __devsaleMock: { addBid: (a: string, l: string, u: number) => void } }).__devsaleMock.addBid(a, 'buyer', 900), asset);
    await expect(page.getByTestId('bid-row')).toHaveCount(1);
    await page.getByTestId('accept').click();
    await expect(page.getByTestId('accept-split')).toContainText('you receive 4.13 sol · fee 0.459 sol');
    await page.getByTestId('confirm-accept').click();
    await expect(page.locator('.empty')).toContainText('this listing is closed');

    await page.locator('nav.main').getByRole('link', { name: 'sold' }).click();
    await expect(page.getByTestId('sold').locator('tbody tr').first()).toContainText('$GRANDMA');
  });

  test('list a lock, then delist it', async ({ page }) => {
    await page.goto('/sell');
    await connect(page);
    await page.getByRole('button', { name: 'a lock' }).click();
    const sign = page.getByTestId('sign-list');
    await expect(sign).toHaveText('sign & list $soggyotter lock');
    await expect(sign).toBeEnabled();
    await sign.click();
    await expect(page.getByTestId('listed')).toContainText('lock is live');
    await page.getByTestId('listed').getByRole('link', { name: 'open the listing' }).click();
    await expect(page.getByRole('heading', { level: 2 })).toContainText('lock');
    await page.getByTestId('delist').click();
    await expect(page.locator('.empty')).toContainText('this listing is closed');
  });

  test('a share outside 1-100 blocks the list button', async ({ page }) => {
    await page.goto('/sell');
    await connect(page);
    await expect(page.getByTestId('coin-row')).toHaveCount(2);
    await page.locator('#pcto').fill('150');
    await expect(page.getByTestId('share-line')).toHaveText('pick a share from 1% to 100%');
    await expect(page.getByTestId('sign-list')).toBeDisabled();
    await page.locator('#pcto').fill('33');
    await expect(page.getByTestId('sign-list')).toHaveText('sign & list 33% of $pixeldog');
    await expect(page.getByTestId('sign-list')).toBeEnabled();
  });
});

test('the wallet is called inside the tap with a transaction prepared beforehand', async ({ page }) => {
  await openFirst(page, 'fee');
  await connect(page);
  await page.evaluate(() => {
    const w = window as unknown as { __log: string[] };
    w.__log = [];
    const orig = window.fetch;
    window.fetch = (...a) => {
      w.__log.push('fetch');
      return orig(...a);
    };
    document.addEventListener(
      'click',
      (e) => {
        if ((e.target as HTMLElement).closest('[data-testid=place-bid]')) w.__log.push('tap');
      },
      true,
    );
  });
  await page.locator('#bid').fill('1.25');
  const place = page.getByTestId('place-bid');
  await expect(place).toBeEnabled();
  await expect(place).toHaveAttribute('data-phase', 'ready');
  await page.evaluate(() => ((window as unknown as { __log: string[] }).__log.length = 0));
  await place.click();
  await expect(page.getByTestId('send-done')).toBeVisible();
  const log = await page.evaluate(() => (window as unknown as { __log: string[] }).__log);
  expect(log[0]).toBe('tap');
  expect(log.slice(1, 2)).not.toContain('fetch');
});
