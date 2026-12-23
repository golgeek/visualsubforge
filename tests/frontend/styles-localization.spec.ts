import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'styles');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized styles ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const dialog = page.getByRole('dialog', {
        name: t('title', { format: 'ASS' }),
      });
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const input = (field: string) =>
        dialog.getByRole('textbox', {
          name: t('input', { field }),
          exact: true,
        });
      const name = input(t('field_name'));
      const size = input(t('field_fontsize'));
      const preview = button(t('preview'));
      const review = dialog.getByRole('region', { name: t('review') });
      const status = dialog.getByRole('status');
      for (const large of [false, true]) {
        await page.goto('/tests/frontend/style-authoring/?language=' + query);
        if (large)
          await page.addStyleTag({
            content:
              'body, dialog, dialog :is(table,small,input,select,button,.note){font-size:16px!important}',
          });
        await expect(dialog).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const capture = async (
          label: string,
          anchor: Locator,
          block: 'start' | 'end' = 'start',
        ) => {
          await anchor.evaluate(
            (el, block) => el.scrollIntoView({ block }),
            block,
          );
          expect(
            await dialog.evaluate((el) =>
              [el, ...el.querySelectorAll('button,th,td,p,summary')]
                .filter((item) => item.scrollWidth > item.clientWidth + 1)
                .map((item) => item.textContent),
            ),
          ).toEqual([]);
          await dialog.screenshot({
            path: info.outputPath(label + (large ? '-large' : '') + '.png'),
          });
        };
        await expect(button(t('edit'))).toBeDisabled();
        await capture('draft', dialog.locator('.draft'));
        await button(text.t('fonts:discard')).click();
        const select = dialog.getByRole('combobox', { name: t('inspect') });
        await expect(select).toHaveValue('Title');
        await select.focus();
        await expectStableLayout(dialog, 'select,.actions button', async () => {
          await select.selectOption('Default');
          await expect(
            dialog.locator('tr').filter({ hasText: t('field_fontsize') }),
          ).toContainText('24');
          await select.selectOption('Title');
          await expect(select).toBeFocused();
        });
        await capture('inspect', dialog.locator('header'));
        await dialog.locator('summary').press('Enter');
        await expect(dialog.locator('details')).toContainText('Unicode 世界');
        await expect(dialog.locator('details')).toContainText('UnknownSetting');
        await capture('script', dialog.locator('details'));
        await capture('note', dialog.locator('.note'), 'end');
        await dialog.locator('summary').press('Enter');
        await button(t('edit')).click();
        await expect(name).toHaveValue('Title');
        await expect(input(t('field_primarycolour'))).toHaveValue('&H000000FF');
        const visual = dialog.getByRole('region', { name: t('visual') });
        const family = visual.getByRole('combobox', { name: t('family') });
        await expect(family).toHaveValue('sans-serif');
        await family.focus();
        await family.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await expectStableLayout(visual, '.sample,input[list]', async () => {
          await family.fill('Missing fixture family');
          await expect(visual).toContainText(t('missingFamily'));
          await expect(family).toBeFocused();
          await family.fill('sans-serif');
        });
        await button(t('bottomRight')).press('Enter');
        await expect(input(t('field_alignment'))).toHaveValue('3');
        await button(t('topCenter')).press('Enter');
        const opacity = visual.getByLabel(
          t('opacityOf', { name: t('visual_primarycolour') }),
          { exact: true },
        );
        await opacity.fill('127');
        await opacity.press('Tab');
        await expect(input(t('field_primarycolour'))).toHaveValue('&H800000FF');
        await opacity.fill('255');
        await opacity.press('Tab');
        await size.fill('42');
        await expect(
          visual.getByRole('spinbutton', { name: t('size'), exact: true }),
        ).toHaveValue('42');
        await capture('visual', visual);
        await capture('colors', visual.locator('.color').first());
        await capture('edit', dialog.locator('h3').first());
        const table = dialog.getByRole('table', { name: t('editFields') });
        await capture('fields', table);
        await expect(table).toContainText('<b>verbatim</b>');
        await expect(table.locator('b')).toHaveCount(0);
        await capture('vendor', table.locator('tr').last());
        await preview.focus();
        await preview.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await expectStableLayout(dialog, '.actions button', async () => {
          await preview.press('Enter');
          await expect(status).toHaveText(t('pending'));
          await expect(preview).toBeFocused();
          await expect(preview).toBeDisabled();
          await host.dispatchEvent('release-preview');
          await expect(status).toHaveText(t('reviewing'));
          await expect(preview).toBeFocused();
        });
        expect(
          JSON.parse((await host.getAttribute('data-operation'))!),
        ).toEqual({
          kind: 'edit',
          name: 'Title',
          fields: [{ name: 'Fontsize', value: '42' }],
        });
        await expect(review).toContainText(t('direct', { count: 1 }));
        await expect(review).toContainText(t('noReferences'));
        await expect(review).toContainText(t('noComments'));
        await expect(review).toContainText(t('ambiguous', { count: 2 }));
        await capture('review', review);
        await capture('accept', button(t('accept')), 'end');
        const next = 'Titre de la séquence finale';
        await name.fill(next);
        await expect(review).toHaveCount(0);
        await expect(dialog.getByRole('alert')).toHaveText(t('changedPreview'));
        await capture('stale', dialog.getByRole('alert'), 'end');
        await preview.click();
        await expect(review).toContainText(t('references', { count: 2500 }));
        await expect(review).toContainText(t('comments', { count: 1 }));
        await expect(review).toContainText(next);
        await capture('rename', review);
        await capture('changes', review.getByRole('table'));
        await button(t('discard')).click();
        await button(t('copy')).click();
        await expect(name).toHaveValue('Title copy');
        await button(t('discard')).click();
        await button(t('new')).click();
        await expect(name).toHaveValue('New style');
        await name.fill('Sous-titres');
        await preview.click();
        await expect(review).toContainText(
          t('created', { name: 'Sous-titres' }),
        );
        await expect(review).toContainText(t('added'));
        await expect(review).toContainText(t('noDirect'));
        await capture('create', review);
      }
    });

    test(`style failures ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const dialog = page.getByRole('dialog', {
        name: t('title', { format: 'ASS' }),
      });
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const preview = button(t('preview'));
      const alert = dialog.getByRole('alert');
      const size = dialog.getByRole('textbox', {
        name: t('input', { field: t('field_fontsize') }),
        exact: true,
      });
      for (const large of [false, true]) {
        await page.goto('/tests/frontend/style-authoring/?language=' + query);
        if (large)
          await page.addStyleTag({
            content:
              'body, dialog, dialog :is(table,small,input,select,button,.note){font-size:16px!important}',
          });
        await button(text.t('fonts:discard')).click();
        await page.evaluate(() => document.fonts.ready);
        const problem = (kind = '') =>
          host.evaluate((el, k) => (el.dataset.problem = k), kind);
        async function capture(kind: string, message: string, title: string) {
          await expect(alert).toHaveText(message);
          await expect(alert).toHaveAttribute('title', title);
          await expect(alert).toBeInViewport({ ratio: 1 });
          expect(
            await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
          ).toBe(true);
          await dialog.screenshot({
            path: info.outputPath(kind + (large ? '-large' : '') + '.png'),
          });
        }
        await problem('form');
        await button(t('edit')).click();
        await capture('form', t('formFailed'), 'Style field size limit');
        await problem();
        await button(t('edit')).click();
        await size.fill('0');
        const field = t('invalidField', { field: t('field_fontsize') });
        for (const [kind, message] of [
          ['field', field],
          ['ambiguous', t('ambiguousName')],
          ['defaultName', t('defaultName')],
          ['definition', t('invalidDefinition')],
          ['reset', t('resetFailed')],
          [
            'tooManyCues',
            t('tooManyCues', {
              limit: new Intl.NumberFormat(text.language).format(100000),
            }),
          ],
          ['future', t('previewFailed')],
        ] as const) {
          await problem(kind);
          const retry = async () => {
            await preview.focus();
            await preview.press('Enter');
            await expect(alert).toHaveText(message);
            await expect(preview).toBeFocused();
            await expect(preview).toBeInViewport({ ratio: 1 });
          };
          // The first activation after editing scrolls back down to Preview.
          if (kind === 'field' || kind === 'ambiguous') await retry();
          else await expectStableLayout(dialog, '.actions button', retry);
          await capture(kind, message, 'ASS / Fontsize / 0');
          await expect(button(t('accept'))).toHaveCount(0);
          if (kind === 'field') {
            await expect(size).toHaveAttribute('aria-invalid', 'true');
            await expect(size).toHaveAccessibleDescription(field);
            await size.fill('42');
            await expect(dialog.getByRole('status')).toBeEmpty();
            await expect(size).not.toHaveAttribute('aria-invalid');
            await expect(alert).toHaveCount(0);
          }
        }
        await problem();
        await size.fill('42');
        await preview.click();
        await expect(button(t('accept'))).toBeEnabled();
        await expect(size).not.toHaveAttribute('aria-invalid');
        await expect(alert).toHaveCount(0);
        await problem('accept');
        await button(t('accept')).click();
        await capture(
          'accept',
          t('acceptFailed'),
          'Review invalidated before acceptance',
        );
        await expect(size).toHaveValue('42');
      }
    });
  }
}

test('Sample the shared style on a paused picture only when expanded', async ({
  page,
}, info) => {
  const text = localeText('en'),
    t = text.getFixedT(null, 'styles');
  await page.goto('/tests/frontend/style-authoring/?language=en&frames');
  const dialog = page.getByRole('dialog'),
    host = page.locator('#test');
  await dialog.getByRole('button', { name: text.t('fonts:discard') }).click();
  await dialog.getByRole('button', { name: t('edit'), exact: true }).click();
  const examples = dialog.getByText(t('examples'), { exact: true });
  await expect(examples).toBeVisible();
  await expect(host).not.toHaveAttribute('data-captures');
  await examples.click();
  const middle = dialog.getByRole('button', { name: /Middle · 1980 ms/ });
  await middle.click();
  await expect(host).toHaveAttribute('data-seek', '1.98');
  await expect(dialog.locator('.onFrame')).toContainText('Red title');
  await expect(host).toHaveAttribute('data-captures', '1');
  await dialog
    .locator('.picture')
    .screenshot({ path: info.outputPath('shot.png') });
  await examples.click();
  await expect(dialog.locator('.picture')).toHaveCount(0);
});
