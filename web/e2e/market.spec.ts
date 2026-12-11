import { expect, test } from '@playwright/test';

test.describe('market', () => {
  test('shows the hero, stats, filters, 12 cards and the footer', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('creator fees');
    // the stat counts real listings only; the mock's last two are demos
    await expect(page.getByTestId('stat-listings')).toHaveText('212');
    await expect(page.locator('article.lc')).toHaveCount(12);
    await expect(page.locator('#count')).toContainText('214 listings');
    await expect(page.getByRole('link', { name: 'github' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'pump.fun' })).toBeVisible();
    await expect(page.locator('footer')).not.toContainText('telegram');
    await expect(page.locator('footer')).toContainText('open source · verified build');
    await expect(page.locator('nav.main')).toContainText('market');
    await expect(page.getByRole('link', { name: 'list for sale' })).toBeVisible();
    await expect(page.getByTestId('connect')).toBeVisible();
  });

  test('cards carry the fee and lock fields of the concept', async ({ page }) => {
    await page.goto('/');
    const fee = page.locator('article[data-kind=fee]').first();
    await expect(fee).toContainText('earned · 30 days');
    await expect(fee).toContainText('fee per trade');
    await expect(fee).toContainText('share for sale');
    await expect(fee).toContainText('highest bid');
    await expect(fee.locator('a.btn')).toBeVisible();
    const lock = page.locator('article[data-kind=lock]').first();
    await expect(lock).toContainText('worth now');
    await expect(lock).toContainText('unlocks in');
    await expect(lock).toContainText('streamflow lock');
  });

  test('type facet: locks only hides stage and earned filters, chip clears it', async ({ page }) => {
    await page.goto('/');
    await page.locator('label.opt', { hasText: 'locks' }).click();
    await expect(page.locator('#count')).toContainText('35 listings');
    await expect(page.locator('#fset-stage')).toHaveCount(0);
    await expect(page.locator('#fset-earned')).toHaveCount(0);
    await expect(page).toHaveURL(/type=lock/);
    await expect(page.locator('article[data-kind=fee]')).toHaveCount(0);
    await page.getByRole('button', { name: /remove filter: locks/ }).click();
    await expect(page.locator('#count')).toContainText('214 listings');
    await expect(page.locator('#fset-stage')).toBeVisible();
  });

  test('stage facet with counts, and a fees earned range in sol', async ({ page }) => {
    await page.goto('/');
    await page.locator('label.opt', { hasText: 'graduated' }).click();
    await expect(page.locator('article[data-kind=fee]').first()).toContainText('graduated');
    await expect(page.locator('article[data-kind=lock]')).toHaveCount(0);
    await page.locator('#emin').fill('2.5');
    await page.locator('#emax').fill('6');
    await expect(page.locator('.achip')).toHaveCount(2);
    await expect(page.locator('.achip').nth(1)).toHaveText('earned 2.5 – 6 sol');
    const shown = await page.locator('article[data-kind=fee] .big:not(.r) b').allInnerTexts();
    expect(shown.length).toBeGreaterThan(0);
    for (const text of shown) {
      expect(text).toMatch(/ sol$/);
      const v = Number(text.replace(/[^\d.]/g, ''));
      expect(v).toBeGreaterThanOrEqual(2.5);
      expect(v).toBeLessThanOrEqual(6);
    }
    await expect(page.locator('.aclear')).toBeVisible();
    await page.locator('.aclear').click();
    await expect(page.locator('.achip')).toHaveCount(0);
    await expect(page.locator('#count')).toContainText('214 listings');
    await page.locator('#emin').fill('5');
    await page.locator('#emax').fill('x');
    await expect(page.locator('.range .rin').nth(1)).toHaveCSS('border-color', 'rgb(255, 90, 106)');
  });

  test('sort select reorders, newest first is the default', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#sort')).toHaveValue('new:asc');
    await page.locator('#sort').selectOption('earned:desc');
    await expect(page).toHaveURL(/sort=earned%3Adesc/);
    const vals = (await page.locator('article[data-kind=fee] .big:not(.r) b').allInnerTexts()).map((t) => Number(t.replace(/[$,]/g, '')));
    expect([...vals].sort((a, b) => b - a)).toEqual(vals);
    await page.locator('#sort').selectOption('unlock:asc');
    await expect(page.locator('article').first()).toHaveAttribute('data-kind', 'lock');
  });

  test('pagination: 12 per page, prev/next, number buttons', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.pg')).toContainText('showing 1–12 of 214');
    await expect(page.getByRole('button', { name: 'previous page' })).toBeDisabled();
    await page.getByRole('button', { name: 'next page' }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(page.locator('.pg')).toContainText('showing 13–24 of 214');
    await page.getByRole('button', { name: 'page 18' }).click();
    await expect(page.locator('.pg')).toContainText('showing 205–214 of 214');
    await expect(page.locator('article.lc')).toHaveCount(10);
    await expect(page.getByRole('button', { name: 'next page' })).toBeDisabled();
  });

  test('demo listings: labelled, last in every sort, and their page takes no bids', async ({ page }) => {
    for (const sort of ['new:asc', 'bid:desc']) {
      await page.goto(`/?sort=${sort}&page=18`);
      const cards = page.locator('article.lc');
      await expect(cards).toHaveCount(10);
      await expect(cards.nth(8)).toHaveAttribute('data-demo', '');
      await expect(cards.nth(9)).toHaveAttribute('data-demo', '');
      await expect(cards.nth(7)).not.toHaveAttribute('data-demo', '');
    }
    const demo = page.locator('article.lc[data-demo]').first();
    await expect(demo.locator('.demotag')).toHaveText('demo');
    await expect(demo.locator('.ft .btn')).toHaveText('bid');
    await demo.locator('.h a').click();
    await expect(page.getByTestId('demo-note')).toContainText('demo listing');
    await expect(page.locator('[data-testid=bids] .aext')).toHaveCount(0);
    // the bid panel works as on a real listing, up to the last button, which sends nothing
    await expect(page.locator('#bid-panel')).toBeVisible();
    await page.getByLabel('bid in sol').fill('2.5');
    await expect(page.getByTestId('split')).toContainText('2.5 sol');
    await expect(page.getByTestId('connect-to-bid')).toHaveCount(0);
    await page.getByTestId('demo-bid').click();
    await expect(page.getByTestId('demo-hint')).toContainText('nothing was sent');
    await expect(page.locator('w3m-modal')).toHaveCount(0);
  });

  test('search from the header and the / shortcut; empty state clears', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('article.lc')).toHaveCount(12);
    await page.keyboard.press('/');
    await expect(page.getByPlaceholder('search')).toBeFocused();
    await page.keyboard.type('moth');
    await expect(page).toHaveURL(/q=moth/);
    await expect(page.locator('#count')).toContainText('matching “moth”');
    const names = await page.locator('article.lc .h a').allInnerTexts();
    expect(names.length).toBeGreaterThan(0);
    expect(names.every((n) => n.includes('moth'))).toBe(true);
    await page.getByPlaceholder('search').fill('zzzzzz');
    await expect(page.locator('.empty')).toContainText('no listings match');
    await page.getByRole('button', { name: 'clear search and filter' }).click();
    await expect(page.locator('article.lc')).toHaveCount(12);
    await expect(page.getByPlaceholder('search')).toHaveValue('');
  });

  test('a card opens its listing page', async ({ page }) => {
    await page.goto('/');
    await page.locator('article[data-kind=fee] .h a').first().click();
    await expect(page).toHaveURL(/\/coin\/[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    await expect(page.locator('.crumb')).toContainText('market');
  });
});
