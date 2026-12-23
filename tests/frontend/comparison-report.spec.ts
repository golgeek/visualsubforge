import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test.use({
  javaScriptEnabled: false,
  offline: true,
  viewport: { width: 360, height: 720 },
});
test('offline discussion pins survive kind filtering and print expands every change', async ({
  page,
}) => {
  const html = await readFile(
    'tests/fixtures/comparison/discussion/expected.html',
    'utf8',
  );
  await page.setContent(html);
  const toggle = async (id: string) =>
    page.locator('label[for="' + id + '"]').click();
  const discussed = page.locator('.change.k-text:has(.threads)').first();
  await expect(discussed).toBeVisible();
  const deletion = discussed.locator('del').first();
  await expect(deletion).toHaveCSS('text-decoration-line', 'line-through');
  const before = await discussed.locator('.side').allTextContents();
  await toggle('f-plain');
  await expect(deletion).toHaveCSS('text-decoration-line', 'none');
  await expect(deletion).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  expect(await discussed.locator('.side').allTextContents()).toEqual(before);
  await toggle('f-text');
  await expect(discussed).toBeHidden();
  await toggle('f-keep');
  await expect(discussed).toBeVisible();
  await toggle('f-expand');
  await expect(discussed.locator('.thread-body').first()).toBeVisible();
  await toggle('f-open');
  await expect(page.locator('.change.k-timing').first()).toBeHidden();
  await toggle('f-keep');
  await expect(discussed).toBeHidden();
  await page.emulateMedia({ media: 'print' });
  await expect(deletion).toHaveCSS('text-decoration-line', 'none');
  for (const side of ['orig', 'rev']) {
    await expect(discussed.locator('.' + side + ' .cn')).toBeVisible();
    await expect(discussed.locator('.' + side + ' .cue-details')).toContainText(
      'Line lengths',
    );
  }
  await expect(discussed).toBeVisible();
  await expect(discussed.locator('.thread-body').first()).toBeVisible();
  await expect(page.locator('.change.k-timing').first()).toBeVisible();
});
