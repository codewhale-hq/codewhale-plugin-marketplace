import {test, expect} from '@playwright/test';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {scaffold, startPreview} from '../../plugins/web-artifacts-builder/scripts/wab.mjs';

test('an optional text credit keeps the artifact local and usable', async ({page}) => {
  const root = mkdtempSync(join(tmpdir(), 'cw-web-credit-'));
  const credit = 'Research & Design <Spring>';
  const outside = [];
  try {
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname === '127.0.0.1') return route.continue();
      outside.push(url.hostname);
      return route.abort();
    });
    for (const enabled of [false, true]) {
      const {dir} = scaffold(join(root, enabled ? 'credit' : 'plain'), {
        title: 'Checklist', credit: enabled ? credit : undefined,
      });
      const {server, url} = await startPreview(join(dir, 'index.html'));
      try {
        await page.goto(url);
        await expect(page.locator('footer')).toHaveCount(enabled ? 1 : 0);
        if (enabled) {
          await expect(page.locator('footer')).toHaveText(credit);
          await expect(page.locator('footer *')).toHaveCount(0);
        }
        await page.getByLabel('New item').fill('Review final copy');
        await page.getByRole('button', {name: 'Add'}).click();
        await expect(page.getByText('Review final copy')).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      } finally {
        server.close();
      }
    }
    expect(outside).toEqual([]);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});
