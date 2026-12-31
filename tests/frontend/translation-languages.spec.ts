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
    test(`subtitle languages ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/projects/?referenceTrial=translation&showExcerpt&language=' +
          query,
      );
      if (width === 400)
        await page.addStyleTag({
          content:
            '.translation :is(button,input,label,p,strong) {font-size:16px!important}',
        });
      const panel = page.getByRole('region', { name: t('title') });
      const form = panel.getByRole('form', { name: t('languages') });
      const source = form.getByRole('textbox', { name: t('sourceLanguage') });
      const target = form.getByRole('textbox', { name: t('targetLanguage') });
      const button = (name: string) =>
        panel.getByRole('button', { name, exact: true });
      const apply = button(t('applyLanguages'));
      const direction = panel.locator('.direction');
      const options = button(t('options'));
      const offset = panel.getByRole('textbox', { name: t('offsetField') });
      const text = page.getByRole('textbox', {
        name: ui.t('editor:text'),
        exact: true,
      });
      const cell = page.locator(
        '.cue-table [data-cue-id="1"] [data-cell="text"]',
      );
      await expect(source).toBeDisabled();
      await expect(target).toHaveValue('');
      await expect(text).toHaveAttribute('lang', '');
      await expect(cell).toHaveAttribute('lang', '');
      const unset = async () => {
        await expect(direction).toHaveRole('status');
        await expect(direction).toHaveClass(/sr-only/);
        await expect(direction).toContainText(t('sourceLanguage'));
        await expect(direction).toContainText(t('targetLanguage'));
        await expect(direction).toContainText(t('unset'));
      };
      await target.fill('fr_CA');
      await apply.press('Enter');
      await expect(target).toBeFocused();
      await expect(target).toHaveAccessibleDescription(t('invalidLanguage'));
      await unset();
      await target.fill(' fr-CA ');
      await target.press('Enter');
      await expect(apply).toBeFocused();
      await expect(direction).toContainText(t('unset'));
      await expect(direction).toContainText('fr-CA');
      await expect(text).toHaveAttribute('lang', 'fr-CA');
      await expect(cell).toHaveAttribute('lang', 'fr-CA');
      await expect(direction).not.toHaveClass(/sr-only/);
      await target.fill(' FR-ca ');
      await target.press('Enter');
      await expect(target).toHaveValue('fr-CA');
      await expect(
        panel.getByText(t('unsaved'), { exact: true }),
      ).toBeVisible();
      await expect(page.locator('.project-state')).toContainText(
        ui.t('workspace:translation'),
      );
      await button(t('attach')).click();
      await options.click();
      await expect(source).toHaveValue('');
      await expect(target).toHaveValue('fr-CA');
      await offset.fill('-255');
      await source.fill('zh-Hant-TW');
      await expect(direction).not.toContainText('zh-Hant-TW');
      const cueStart = page.getByLabel(ui.t('editor:cueStart'), {
        exact: true,
      });
      await cueStart.evaluate((el) => {
        (el as HTMLInputElement).value = '00:00:';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await source.press('Enter');
      await expect(apply).toBeFocused();
      await expect(direction).toContainText('zh-Hant-TW');
      await expect(offset).toHaveValue('-255');
      await expect(cueStart).toHaveValue('00:00:');
      await expect(
        panel.getByText(t('offset', { value: '-1500' })),
      ).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      expect(
        await panel.evaluate((el) =>
          [el, ...el.querySelectorAll('.direction,.settings,form,label,button')]
            .filter((n) => n.scrollWidth > n.clientWidth + 1)
            .map((n) => n.textContent?.slice(0, 60)),
        ),
      ).toEqual([]);
      await panel.screenshot({ path: info.outputPath('languages.png') });
      await target.fill('es-419');
      await offset.press('Enter');
      await expect(
        panel.getByText(t('offset', { value: '-255' })),
      ).toBeVisible();
      await expect(button(t('apply'))).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(source).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(target).toBeFocused();
      await expect(target).toHaveValue('es-419');
      await expect(direction).toContainText('fr-CA');
      await apply.press('Enter');
      await expect(direction).toContainText('es-419');
      await expect(text).toHaveAttribute('lang', 'es-419');
      await expect(cell).toHaveAttribute('lang', 'es-419');
      await offset.fill('+15');
      await offset.press('Enter');
      await expect(options).toBeFocused();
      await expect(options).toHaveAttribute('aria-expanded', 'false');
      await expect(
        panel.getByText('Été 世界', { exact: true }),
      ).toHaveAttribute('lang', 'zh-Hant-TW');
      const excerpt = panel.locator('.reference-rows button > span').first();
      await expect(excerpt).toContainText(t('excerpt'));
      await expect(excerpt).not.toHaveAttribute('lang');
      await options.click();
      await button(t('detach')).click();
      await expect(source).toBeDisabled();
      await expect(source).toHaveValue('');
      await expect(target).toHaveValue('es-419');
      await target.fill('  ');
      await apply.press('Enter');
      await unset();
      await expect(text).toHaveAttribute('lang', '');
      await expect(cell).toHaveAttribute('lang', '');
      await expect(target).toHaveValue('');
    });
  }
}

test('a failed language change keeps the previous direction and new draft', async ({
  page,
}) => {
  await page.goto('/tests/frontend/projects/?referenceTrial=translation');
  const panel = page.getByRole('region', { name: 'Translation reference' });
  const target = panel.getByRole('textbox', { name: 'Target language' });
  const source = panel.getByRole('textbox', { name: 'Source language' });
  const direction = panel.locator('.direction');
  await panel.getByRole('button', { name: 'Attach reference…' }).click();
  await panel.getByRole('button', { name: 'Options' }).click();
  await source.fill('en-US');
  await target.fill('fr');
  await target.press('Enter');
  await expect(direction).toContainText('en-US');
  await page.evaluate(() => {
    document.body.dataset.rejectLanguages = 'yes';
  });
  await source.fill('fr');
  await target.fill('en-US');
  await target.press('Enter');
  await expect(panel.getByRole('alert').locator('span')).toHaveAttribute(
    'title',
    'Rejected language update',
  );
  await expect(direction).toContainText(/en-US.*fr/);
  await expect(source).toHaveValue('fr');
  await expect(target).toHaveValue('en-US');
  await page.evaluate(() => {
    delete document.body.dataset.rejectLanguages;
  });
  await target.press('Enter');
  await expect(direction).toContainText(/fr.*en-US/);
  await panel.getByRole('button', { name: 'Replace reference…' }).click();
  await expect(direction).toContainText(/Unset.*en-US/);
  const text = page.getByRole('textbox', { name: 'Subtitle text' });
  await expect(text).toHaveAttribute('lang', 'en-US');
  await text.fill('');
  await expect(text).not.toHaveAttribute('lang');
  await expect(text).toHaveAttribute(
    'placeholder',
    localeText('en').t('editor:placeholder'),
  );
});

test('estimated encoding and unsaved language stay distinct in a narrow panel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 300 });
  await page.goto(
    '/tests/frontend/projects/?referenceTrial=translation&legacyReference&restoreEstimated',
  );
  const panel = page.getByRole('region', { name: 'Translation reference' });
  const options = panel.getByRole('button', { name: 'Options' });
  await options.click();
  const source = panel.getByRole('textbox', { name: 'Source language' });
  await source.fill('hu');
  await source.press('Enter');
  await expect(panel.locator('.direction')).toContainText('hu');
  await options.click();
  const warnings = panel.locator('header .warning');
  await expect(warnings).toHaveCount(2);
  expect(
    await warnings.evaluateAll((nodes) => {
      const [a, b] = nodes.map((node) => node.getBoundingClientRect());
      return (
        a &&
        b &&
        (a.right <= b.left ||
          a.left >= b.right ||
          a.bottom <= b.top ||
          a.top >= b.bottom)
      );
    }),
  ).toBeTruthy();
  await panel.getByRole('button', { name: /Estimated/ }).click();
  await expect(
    panel.getByRole('combobox', { name: 'Check reference encoding' }),
  ).toHaveAccessibleDescription(localeText('en').t('translation:sourceReset'));
});

test('only target language drafts follow the target across reference changes', async ({
  page,
}) => {
  await page.goto('/tests/frontend/projects/?referenceTrial=translation');
  const panel = page.getByRole('region', { name: 'Translation reference' });
  const button = (name: string) =>
    panel.getByRole('button', { name, exact: true });
  const source = panel.getByRole('textbox', { name: 'Source language' });
  const target = panel.getByRole('textbox', { name: 'Target language' });
  const direction = panel.locator('.direction');

  await target.fill(' fr-CA ');
  await button('Attach reference…').click();
  await button('Options').click();
  await expect(target).toHaveValue(' fr-CA ');
  await expect(direction).not.toContainText('fr-CA');
  await source.fill('es');
  await source.press('Enter');
  await expect(direction).toContainText(/es.*fr-CA/);

  await target.fill('');
  await source.fill('de');
  await button('Replace reference…').click();
  await button('Options').click();
  await expect(source).toHaveValue('');
  await expect(target).toHaveValue('');
  await expect(direction).toContainText(/Unset.*fr-CA/);

  await source.fill('fr');
  await target.fill('en_US');
  await button('Detach reference').click();
  await expect(source).toBeDisabled();
  await expect(source).toHaveValue('');
  await expect(target).toHaveValue('en_US');
  await target.press('Enter');
  await expect(target).toHaveAttribute('aria-invalid', 'true');
  await expect(direction).toContainText(/Unset.*fr-CA/);

  await button('Start target copy…').click();
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await button('Options').click();
  await expect(source).toHaveValue('');
  await expect(target).toHaveValue('');
  await expect(direction).toHaveClass(/sr-only/);
});
