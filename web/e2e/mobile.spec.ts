import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const noOverflow = async (page: Page) => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over).toBeLessThanOrEqual(0);
  // tables must fit too, not hide columns behind a sideways scroll
  const tables = await page.evaluate(() => [...document.querySelectorAll('.tblw')].map((el) => el.scrollWidth - el.clientWidth));
  for (const t of tables) expect(t).toBeLessThanOrEqual(1);
};

test('market on a phone: one column, filters behind a toggle, nav stays reachable', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('article.lc')).toHaveCount(12);
  await noOverflow(page);
  await expect(page.locator('header nav.main')).toBeVisible();
  await expect(page.getByRole('link', { name: 'list for sale' })).toBeVisible();
  const cols = await page.locator('.grid').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  expect(cols).toBe(1);
  await expect(page.locator('#sidebody')).toBeHidden();
  const toggle = page.locator('.sidetoggle');
  await expect(toggle).toHaveText('filters');
  await toggle.click();
  await expect(page.locator('#sidebody')).toBeVisible();
  await page.locator('label.opt', { hasText: 'locks' }).click();
  await expect(toggle).toHaveText('filters · 1');
  await expect(page.locator('.pg .num').first()).toBeHidden();
  await toggle.click();
  await expect(page.locator('#sidebody')).toBeHidden();
});

for (const path of ['/sell', '/sold', '/devsale']) {
  test(`no horizontal overflow on ${path}`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await noOverflow(page);
  });
}

test('listing pages fit a phone', async ({ page }) => {
  for (const kind of ['fee', 'lock']) {
    await page.goto('/');
    await page.locator(`article[data-kind=${kind}] .h a`).first().click();
    await expect(page).toHaveURL(kind === 'lock' ? /\/lock\// : /\/coin\//);
    await expect(page.locator('.share')).toBeVisible();
    await page.waitForTimeout(400);
    await noOverflow(page);
  }
});

test('on a phone the bid button jumps to the bid panel', async ({ page }) => {
  await page.goto('/');
  await page.locator('article[data-kind=fee] .h a').first().click();
  const jump = page.getByTestId('jump-bid');
  await expect(jump).toBeVisible();
  await jump.click();
  await expect(page.locator('#bid-panel')).toBeInViewport();
});
