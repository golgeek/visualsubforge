import { expect, test, type Page } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';

for (const language of layoutLocales) {
  const t = localeText(language).getFixedT(null, 'plugins');
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`inspection grants no permissions ${language} at ${width}x${height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      const query = language === 'pseudo' ? 'en&pseudo' : language;
      await page.goto(
        '/tests/frontend/plugins/?vssFolder&manifest&language=' + query,
      );
      const host = page.locator('#test');
      const dialog = page.getByRole('dialog');
      const info = dialog.locator('.manifest');
      const automatic = dialog.getByRole('checkbox', { name: t('automatic') });
      const run = dialog.getByRole('button', { name: t('run'), exact: true });
      const inspect = info.getByRole('button', { name: t('inspectPackage') });
      await inspect.focus();
      await inspect.press('Enter');
      await expect(info.getByRole('status')).toHaveText(t('localPackage'));
      await expect(inspect).toBeFocused();
      await expect(info.locator('dd')).toHaveText([
        '<img src=x onerror=alert(1)> · local.checker · vsf-1',
        'es-419, fr-CA',
        'rules, scene-data',
        'a'.repeat(64),
        '"<b>literal</b>"',
        'false',
      ]);
      await info.locator('summary').press('Enter');
      await expect(info.locator('details dd').first()).toBeVisible();
      await expect(info.locator('img,b')).toHaveCount(0);
      expect(
        await info.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await expect(automatic).toBeDisabled();
      await expect(host).toHaveAttribute('data-starts', '0');
      await run.click();
      await expect(host).toHaveAttribute('data-pin', 'a'.repeat(64));
      await expect(automatic).toBeEnabled();
      await expect(automatic).not.toBeChecked();
      await host.evaluate((el) => {
        el.dataset.unknown = '1';
      });
      await inspect.click();
      await expect(info.locator('dd').nth(1)).toHaveText(t('notDeclared'));
      await expect(automatic).toBeDisabled();
      await host.evaluate((el) => {
        el.dataset.fault = 'plugin_manifest';
      });
      await inspect.click();
      await expect(info.getByRole('alert')).toHaveText(t('manifestFailed'));
      await expect(info.getByRole('alert')).toHaveAccessibleName('');
      await expect(info.locator('dl')).toHaveCount(0);
      await expect(run).toBeDisabled();
      await host.evaluate((el) => {
        delete el.dataset.fault;
      });
      await inspect.click();
      await run.click();
      await expect(host).toHaveAttribute('data-pin', 'b'.repeat(64));
      await expect(host).toHaveAttribute('data-starts', '2');
    });
  }
}

async function inspectReplacement(page: Page) {
  const t = localeText('en').getFixedT(null, 'plugins');
  await page.goto('/tests/frontend/plugins/?vssFolder&manifest&language=en');
  const host = page.locator('#test');
  const dialog = page.getByRole('dialog');
  const inspect = dialog.getByRole('button', { name: t('inspectPackage') });
  const automatic = dialog.getByRole('checkbox', { name: t('automatic') });
  await inspect.click();
  await dialog.getByRole('button', { name: t('run'), exact: true }).click();
  await expect(automatic).toBeEnabled();
  await inspect.click();
  await expect(automatic).toBeEnabled();
  await automatic.check();
  await expect(host).toHaveAttribute('data-automatic', /"suggest":false/);
  const saved = await host.getAttribute('data-automatic');
  await host.evaluate((el) => {
    el.dataset.unknown = '1';
  });
  await inspect.click();
  await expect(dialog.getByText(t('previousGrant'))).toBeVisible();
  await expect(automatic).toBeChecked();
  await expect(
    dialog.getByRole('checkbox', { name: t('suggest') }),
  ).toHaveCount(0);
  await dialog.getByText(t('preferences'), { exact: true }).click();
  await dialog.getByLabel(t('pluginCps')).fill('24');
  await host.evaluate((el) => el.dispatchEvent(new Event('save-grants')));
  await expect(host).toHaveAttribute('data-saved', 'done');
  await expect(host).toHaveAttribute('data-automatic', saved!);
  return { host, dialog, inspect, automatic, saved: saved!, t };
}

test('inspection keeps old permissions separate from replacement settings', async ({
  page,
}) => {
  const { host, dialog, automatic, t } = await inspectReplacement(page);
  await host.evaluate((el) => {
    el.dataset.changed = '1';
  });
  await dialog.getByRole('button', { name: t('run'), exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText(t('packageChanged'));
  await expect(automatic).toBeChecked();
  await expect(dialog.getByText(t('previousGrant'))).toBeVisible();
  await automatic.uncheck();
  await expect(host).toHaveAttribute('data-automatic', '[]');
  await expect(automatic).toBeDisabled();
});

test('checking the original package again restores its automatic settings', async ({
  page,
}) => {
  const { host, dialog, inspect, automatic, saved, t } =
    await inspectReplacement(page);
  await host.evaluate((el) => {
    delete el.dataset.unknown;
    delete el.dataset.saved;
  });
  await inspect.click();
  await expect(dialog.locator('.manifest dd').nth(1)).toHaveText(
    'es-419, fr-CA',
  );
  const notice = dialog.getByText(t('previousGrant'));
  await expect(notice).toBeVisible();
  await dialog.getByRole('button', { name: t('run'), exact: true }).click();
  await expect(host).toHaveAttribute('data-starts', '2');
  await expect(host).toHaveAttribute('data-pin', 'a'.repeat(64));
  await expect(notice).toHaveCount(0);
  await expect(automatic).toBeChecked();
  await expect(
    dialog.getByRole('checkbox', { name: t('suggest') }),
  ).toBeEnabled();
  await host.evaluate((el) => el.dispatchEvent(new Event('save-grants')));
  await expect(host).toHaveAttribute('data-saved', 'done');
  const [original] = JSON.parse(saved);
  expect(original.cps).not.toBe('24');
  expect(JSON.parse((await host.getAttribute('data-automatic'))!)).toEqual([
    { ...original, cps: '24' },
  ]);
});

for (const failure of ['inspection', 'changed']) {
  test(`other enabled checkers finish when a package fails (${failure})`, async ({
    page,
  }) => {
    const t = localeText('en').getFixedT(null, 'plugins');
    await page.goto(
      '/tests/frontend/plugins/?vssFolder&batch&inspect&language=en',
    );
    const host = page.locator('#test');
    const dialog = page.getByRole('dialog');
    const automatic = dialog.getByRole('checkbox', { name: t('automatic') });
    await expect(automatic).toBeEnabled();
    await host.evaluate((el, failure) => {
      if (failure === 'inspection') el.dataset.fault = 'plugin_manifest';
      else el.dataset.changed = '1';
    }, failure);
    await dialog.getByRole('button', { name: t('inspectPackage') }).click();
    await dialog
      .getByRole('button', { name: t('runEnabled', { total: 3 }) })
      .click();
    const results = dialog.getByRole('region', { name: t('combined') });
    await expect(results.getByRole('alert')).toContainText(
      t(failure === 'inspection' ? 'manifestFailed' : 'packageChanged'),
    );
    await expect(results.getByRole('heading')).toHaveText(
      t('findings', { total: 101 }),
    );
    await expect(results.getByRole('listitem').first()).toContainText(
      'duration',
    );
    await expect(automatic).toBeDisabled();
    await expect(host).toHaveAttribute(
      'data-starts',
      failure === 'inspection' ? '2' : '3',
    );
  });
}

test('an inspection failure between jobs preserves the last admitted checker', async ({
  page,
}) => {
  const t = localeText('en').getFixedT(null, 'plugins');
  await page.goto(
    '/tests/frontend/plugins/?vssFolder&batch&inspect&language=en',
  );
  const host = page.locator('#test');
  const dialog = page.getByRole('dialog');
  await dialog
    .getByRole('button', { name: /2\. broken\/manifest.json/ })
    .click();
  await host.evaluate((el) => {
    el.dataset.fault = 'plugin_manifest';
  });
  await dialog.getByRole('button', { name: t('inspectPackage') }).click();
  await dialog
    .getByRole('button', { name: t('runEnabled', { total: 3 }) })
    .click();
  const results = dialog.getByRole('region', { name: t('combined') });
  await expect(results.getByRole('alert')).toContainText(t('manifestFailed'));
  await expect(results.getByRole('heading')).toHaveText(
    t('findings', { total: 202 }),
  );
  await expect(host).toHaveAttribute('data-starts', '2');
  await expect(host).toHaveAttribute('data-predecessor', '1');
});
