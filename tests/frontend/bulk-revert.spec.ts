import { english } from '../../src/lib/i18n/language';
import { expect, test } from '@playwright/test';

for (const target of ['all', 'timing'] as const) {
  test(
    'bulk revert uses the accepted ' +
      target +
      ' page after out-of-order reads',
    async ({ page }) => {
      await page.goto('/tests/frontend/version-comparison/?bulkRevert');
      const host = page.locator('#test');
      const panel = page.getByRole('region', { name: 'Changes', exact: true });
      const filters = page.getByRole('navigation', { name: 'Change filters' });
      const bulk = panel.getByRole('button', { name: /^Revert \d/ });
      await expect(bulk).toHaveText('Revert 201 Changes');
      const other = target === 'all' ? 'timing' : 'all';
      const filter = (kind: string) =>
        filters.getByRole('button', {
          name: kind === 'all' ? 'All' : 'Timing',
          exact: true,
        });
      if (other === 'all') {
        await filter('timing').click();
        await expect(bulk).toHaveText('Revert 1 Timing Change');
      }
      async function hold(kind: string) {
        await host.evaluate((el, kind) => {
          el.dataset.holdFilter = kind;
        }, kind);
        await filter(kind).click();
        await expect(host).toHaveAttribute('data-waiting-filter', kind);
        await expect(bulk).toBeDisabled();
      }
      await hold(other);
      await hold(target);
      await host.dispatchEvent('release-' + target);
      await expect(bulk).toBeEnabled();
      const expected = target === 'all' ? 201 : 1;
      await expect(bulk).toHaveText(
        target === 'all' ? 'Revert 201 Changes' : 'Revert 1 Timing Change',
      );
      await host.dispatchEvent('release-' + other);
      await host.evaluate((el) => {
        delete el.dataset.holdFilter;
      });
      await bulk.click();
      await expect(host).toHaveAttribute('data-reverted-filter', target);
      await expect(host).toHaveAttribute('data-reverted', String(expected));
    },
  );
}

test('a rejected comparison page clears loading and a later read enables bulk revert', async ({
  page,
}) => {
  await page.goto('/tests/frontend/version-comparison/?bulkRevert');
  const host = page.locator('#test');
  const panel = page.getByRole('region', { name: 'Changes', exact: true });
  const bulk = panel.getByRole('button', { name: /^Revert \d/ });
  await expect(bulk).toBeEnabled();
  await host.evaluate((el) => {
    el.dataset.rejectFilter = 'timing';
  });
  await panel.getByRole('button', { name: 'Timing', exact: true }).click();
  await expect(panel.getByRole('alert')).toHaveText(
    english.t('changes:unavailable'),
  );
  await expect(panel.getByRole('alert')).toHaveAttribute(
    'title',
    'Comparison page read failed',
  );
  await expect.soft(panel).toHaveAttribute('aria-busy', 'false');
  await expect(bulk).toHaveText('Revert 0 Changes');
  await expect(bulk).toBeDisabled();
  await panel.getByRole('button', { name: 'All', exact: true }).click();
  await expect(bulk).toBeEnabled();
  await expect(bulk).toHaveText('Revert 201 Changes');
  await expect(panel.getByRole('alert')).toHaveCount(0);
});

test('a document without a review path has no pending comparison page', async ({
  page,
}) => {
  await page.goto('/tests/frontend/version-comparison/?bulkRevert');
  const host = page.locator('#test');
  const panel = page.getByRole('region', { name: 'Changes', exact: true });
  const bulk = panel.getByRole('button', { name: /^Revert \d/ });
  await expect(bulk).toBeEnabled();
  await host.evaluate((el) => {
    el.dataset.holdFilter = 'timing';
    el.dataset.rejectFilter = 'timing';
  });
  await panel.getByRole('button', { name: 'Timing', exact: true }).click();
  await expect(host).toHaveAttribute('data-waiting-filter', 'timing');
  await host.dispatchEvent('end-review');
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await expect(panel).toContainText('Attach an original to review changes');
  await host.dispatchEvent('release-timing');
  await expect(host).toHaveAttribute('data-rejected-filter', 'timing');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel).toHaveAttribute('aria-busy', 'false');
  await expect(bulk).toBeDisabled();
  await expect(bulk).toHaveText('Revert 0 Changes');
});
