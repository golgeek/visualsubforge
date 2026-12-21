import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const t = localeText(language).getFixedT(null, 'plugins');
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`plugin settings ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      const query = language === 'pseudo' ? 'en&pseudo' : language;
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/plugins/?vssFolder&paused&language=' + query,
      );
      const dialog = page.getByRole('dialog', { name: t('title') });
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const photo = async (key: string, area: Locator) => {
        await area.scrollIntoViewIfNeeded();
        await area.screenshot({ path: info.outputPath(key + '.png') });
        expect
          .soft(
            await area.evaluate((el) => el.scrollWidth - el.clientWidth),
            key,
          )
          .toBeLessThanOrEqual(1);
      };
      await button(t('importFolder')).click();
      await button(t('trustImport')).click();
      await page.evaluate(() => document.fonts.ready);
      const form = dialog.getByRole('group', { name: t('runOptions') });
      const scope = form.locator('.scope');
      const toggle = scope.getByRole('checkbox', { name: t('provideCursor') });
      const cursor = form.locator('.cursor');
      const summary = form.locator('summary');
      await expect(toggle).toBeChecked();
      await expect(cursor).toContainText('01:01');
      await photo('scope', scope);
      await photo('position', cursor);
      await photo('hint', form.getByText(t('cursorHint')));
      await expectStableLayout(
        form,
        '.cursor,summary,.scope select',
        async () => {
          await toggle.evaluate((el) => (el as HTMLInputElement).click());
          await expect(cursor).toHaveText(t('noCursor'));
        },
      );
      await photo('hidden', cursor);
      await page.addStyleTag({
        content:
          'dialog :is(p, label, legend, summary, input, select, button, .parameter){font-size:16px!important}',
      });
      await scope.locator('select').selectOption('selected');
      await photo('selected', scope);
      await photo('info', form.locator('p').first());
      await summary.click();
      await photo('title', summary);
      await photo('defaults', form.getByText(t('defaults')));
      await photo('parameter', form.locator('.parameter'));
      await photo('targets', form.locator('.preferences'));
      await photo('targetsHint', form.getByText(t('targetsHint')));
      await photo('actions', button(t('addSetting')).locator('..'));
      await photo('settingsHint', form.getByText(t('settingsHint')));
      const run = button(t('run'));
      const alert = dialog.getByRole('alert');
      const cps = form.getByLabel(t('pluginCps'));
      const rs = form.getByLabel(t('pluginRs'));
      const filter = form.getByLabel(t('pluginFilter'));
      await expect(cps).toHaveAttribute('placeholder', t('useProfile'));
      await expect(rs).toHaveAttribute('placeholder', t('noTarget'));
      await expect(run).toBeEnabled();
      await cps.focus();
      // WebKit can scroll the offscreen field into view on the next paint.
      // Measure validation from the point where the user can see the field.
      await expect(cps).toBeInViewport({ ratio: 1 });
      await expectStableLayout(run.locator('..'), 'button', async () => {
        await cps.fill('-1');
        await expect(alert).toHaveText(t('invalidCps'));
        await expect(run).toBeDisabled();
        await expect(cps).toBeFocused();
      });
      await photo('invalid', alert);
      await cps.fill('20');
      await rs.fill('1.5');
      await expect(alert).toHaveText(t('invalidRs'));
      await rs.fill('');
      await filter.fill('-1');
      await expect(alert).toHaveText(t('invalidFilter'));
      await filter.fill('0');
      await expect(run).toBeEnabled();
      const override = button(t('override'));
      await override.focus();
      await expect(override).toBeInViewport({ ratio: 1 });
      await expectStableLayout(
        form,
        '.parameter button, .preferences input',
        async () => {
          await override.press('Enter');
          await expect(button(t('reset'))).toBeFocused();
        },
      );
      await photo('reset', form.locator('.parameter'));
      const row = form.locator('.setting').first();
      const name = row.getByLabel(t('settingName', { number: 1 }));
      const type = row.getByLabel(t('settingType', { number: 1 }));
      const value = row.getByLabel(t('settingValue', { number: 1 }));
      await expect(name).toHaveValue('ParamDuration');
      await expect(type).toHaveValue('number');
      await expect(value).toHaveValue('1000');
      await photo('number', row);
      await value.fill('invalid');
      await expect(alert).toHaveText(
        t('invalidNumber', { name: 'ParamDuration' }),
      );
      await type.selectOption('boolean');
      await expect(value).toHaveValue('false');
      await expect(run).toBeEnabled();
      await photo('boolean', row);
      await value.selectOption('true');
      await button(t('addSetting')).click();
      const second = form.locator('.setting').nth(1);
      const secondName = second.getByLabel(t('settingName', { number: 2 }));
      await expect(alert).toHaveText(t('invalidName'));
      await photo('nameError', alert);
      await secondName.fill('ParamDuration');
      await expect(alert).toHaveText(
        t('duplicateSetting', { name: 'ParamDuration' }),
      );
      await secondName.fill('Parameter' + 'A'.repeat(119));
      await second
        .getByLabel(t('settingValue', { number: 2 }))
        .fill('é'.repeat(2049));
      await expect(alert).toHaveText(
        t('tooLong', { name: 'Parameter' + 'A'.repeat(119) }),
      );
      await photo('long', alert);
      await button(t('removeSetting', { number: 2 })).click();
      await expect(run).toBeEnabled();
      await button(t('reset')).click();
      await expect(row).toHaveCount(0);
      await expect(page.locator('#test')).toHaveAttribute('data-starts', '0');
      expect(
        await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
    });
  }
}
