import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';

for (const language of layoutLocales) {
  const ui = localeText(language);
  const t = ui.getFixedT(null, 'translation');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`memory controls keep target and reference drafts ${language} ${width}x${height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/projects/?referenceTrial=translation&language=' +
          query,
      );
      const panel = page.getByRole('region', { name: t('title') });
      const summary = panel.locator('.memory > button');
      const button = (name: string) =>
        panel.getByRole('button', { name, exact: true });
      const target = panel.getByRole('textbox', { name: t('targetLanguage') });
      await target.fill(' fr-CA ');
      await expect(summary).toHaveAccessibleName(t('memory'));
      await expect(summary).toHaveAttribute('aria-expanded', 'false');
      await summary.press('Enter');
      await expect(summary).toHaveAttribute('aria-expanded', 'true');
      await button(t('createMemory')).focus();
      await page.keyboard.press('Shift+Tab');
      await expect(summary).toBeFocused();
      await page.keyboard.press('Space');
      await expect(summary).toHaveAttribute('aria-expanded', 'false');
      await expect(summary).toBeInViewport();
      await expect(button(t('createMemory'))).toHaveCount(0);
      await summary.press('Enter');
      await button(t('createMemory')).press('Enter');
      await expect(summary).toContainText('Série.vsftm');
      await expect(summary).toBeFocused();
      await expect(target).toHaveValue(' fr-CA ');
      await expect(page.locator('body')).toHaveAttribute(
        'data-picker',
        'createTranslationMemory',
      );
      await button(t('attach')).click();
      await button(t('options')).click();
      const source = panel.getByRole('textbox', { name: t('sourceLanguage') });
      const offset = panel.getByRole('textbox', { name: t('offsetField') });
      await source.fill('es-MX');
      await offset.fill('-');
      await expect(summary).toHaveAttribute('aria-expanded', 'false');
      await summary.press('Enter');
      const locate = button(t('locateMemory'));
      await locate.press('Enter');
      await expect(
        panel.getByText('/backup/Série.vsftm', { exact: true }),
      ).toBeVisible();
      await expect(page.locator('body')).toHaveAttribute(
        'data-memory-action',
        'relocate',
      );
      await expect(locate).toBeFocused();
      await button(t('detachMemory')).press('Enter');
      await expect(summary).toBeFocused();
      await expect(summary).not.toContainText('.vsftm');
      await button(t('attachMemory')).press('Enter');
      await expect(page.locator('body')).toHaveAttribute(
        'data-memory-action',
        'loadMemory',
      );
      await expect(summary).toBeFocused();
      await expect(summary).toContainText('Série.vsftm');
      await expect(source).toHaveValue('es-MX');
      await expect(target).toHaveValue(' fr-CA ');
      await expect(offset).toHaveValue('-');
      await expect(panel.locator('.direction')).not.toContainText('es-MX');
      expect(
        await panel
          .locator('.memory')
          .evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
    });
  }
}

test('cancel memory picker and worker, then retry after a refused file', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.goto('/tests/frontend/projects/?referenceTrial=translation');
  const panel = page.getByRole('region', { name: 'Translation reference' });
  const summary = panel.locator('.memory > button');
  const attach = panel.getByRole('button', { name: 'Attach memory…' });
  await summary.click();
  await page.evaluate(() => {
    document.body.dataset.cancelMemoryPicker = '1';
  });
  await attach.click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-picker',
    'translationMemory',
  );
  await expect(attach).toBeEnabled();
  await expect(page.locator('body')).not.toHaveAttribute(
    'data-memory-action',
    /.+/,
  );
  await page.evaluate(() => {
    delete document.body.dataset.cancelMemoryPicker;
    document.body.dataset.holdMemory = '1';
  });
  await attach.click();
  const cancel = panel.getByRole('button', { name: 'Cancel memory operation' });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await cancel.click();
  await expect(attach).toBeEnabled();
  await expect(summary).not.toContainText('.vsftm');
  await page.evaluate(() => {
    delete document.body.dataset.holdMemory;
    document.body.dataset.memoryError =
      'Unsupported translation memory version';
  });
  await attach.click();
  await expect(panel.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await expect(panel.getByRole('alert')).toContainText(
    'compatible VSF version',
  );
  await expect(summary).not.toContainText('.vsftm');
  await panel.getByRole('button', { name: 'Dismiss' }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(summary).toBeFocused();
  await expect(summary).not.toContainText('.vsftm');
  await page.evaluate(() => {
    delete document.body.dataset.memoryError;
  });
  await attach.click();
  await expect(summary).toContainText('Série.vsftm');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  const detach = panel.getByRole('button', { name: 'Detach memory' });
  await page.evaluate(() => {
    document.body.dataset.rejectDetach = '1';
  });
  await detach.click();
  await panel.getByRole('button', { name: 'Dismiss' }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(summary).toBeFocused();
  await expect(summary).toContainText('Série.vsftm');
  await page.evaluate(() => {
    delete document.body.dataset.rejectDetach;
  });
  await detach.click();
  await expect(summary).not.toContainText('.vsftm');
});

test('refused memory names explain how to retry before publication', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.goto('/tests/frontend/projects/?referenceTrial=translation');
  const panel = page.getByRole('region', { name: 'Translation reference' });
  const summary = panel.locator('.memory > button');
  await summary.click();
  for (const reason of [
    'Choose a new .vsftm file',
    'Output already exists: /Série.vsftm',
  ]) {
    await page.evaluate((reason) => {
      document.body.dataset.memoryError = reason;
    }, reason);
    await panel.getByRole('button', { name: 'Create memory…' }).click();
    const alert = panel.getByRole('alert');
    await expect(alert).toBeInViewport({ ratio: 1 });
    await expect(alert).toContainText('Memory not created');
    await expect(alert).toContainText('new .vsftm');
    await expect(alert.locator('span')).toHaveAttribute('title', reason);
    await expect(summary).not.toContainText('.vsftm');
    await panel.getByRole('button', { name: 'Dismiss' }).click();
    await expect(summary).toBeFocused();
  }
});

test('cancel memory acceptance without hiding an unconfirmed creation', async ({
  page,
}) => {
  await page.goto('/tests/frontend/projects/?referenceTrial=translation');
  const panel = page.getByRole('region', { name: 'Translation reference' });
  const summary = panel.locator('.memory > button');
  const alert = panel.getByRole('alert');
  const cancel = panel.getByRole('button', { name: 'Cancel memory operation' });
  await summary.click();
  const pause = async (stage: 'before' | 'after' | 'failure') => {
    await page.evaluate((stage) => {
      document.body.dataset.pauseAcceptance = stage;
    }, stage);
  };
  await pause('before');
  const attach = panel.getByRole('button', { name: 'Attach memory…' });
  await attach.click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-acceptance-paused',
    'before',
  );
  await cancel.click();
  await expect(attach).toBeEnabled();
  await expect(summary).not.toContainText('.vsftm');
  await expect(alert).toHaveCount(0);

  // Real failure followed by Cancel during the status refresh.
  await pause('failure');
  await panel.getByRole('button', { name: 'Create memory…' }).click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-acceptance-paused',
    'failure',
  );
  await cancel.click();
  await expect(alert).toContainText('Creation unconfirmed');
  await expect(summary).not.toContainText('.vsftm');
  await panel.getByRole('button', { name: 'Dismiss' }).click();

  // The write won the race. Refresh the link, but keep the warning about the lost reply.
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.evaluate(() => {
    document.body.dataset.memoryDestination =
      '/production/' + 'episode-'.repeat(22) + '/Série.vsftm';
  });
  await pause('after');
  await panel.getByRole('button', { name: 'Create memory…' }).click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-acceptance-paused',
    'after',
  );
  await cancel.click();
  await expect(summary).toContainText('Série.vsftm');
  await expect(alert).toContainText('Creation unconfirmed');
  await expect(alert).toBeInViewport({ ratio: 1 });
});
