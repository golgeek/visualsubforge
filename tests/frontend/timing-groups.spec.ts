import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const lang of layoutLocales) {
  const t = localeText(lang).getFixedT(null, 'issues');
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`Group speech and inspect a shared interval in ${lang} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/timing-groups/?language=' +
          (lang === 'pseudo' ? 'en&pseudo' : lang),
      );
      const dialog = page.getByRole('dialog', { name: t('timingGroups') });
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const host = page.locator('#test');
      const capture = async (name: string) => {
        await expect(dialog).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        expect(
          await dialog.evaluate((el) =>
            [el, ...el.querySelectorAll('header,.body,footer,label,button')]
              .filter((e) => e.scrollWidth > e.clientWidth + 1)
              .map((e) => e.outerHTML.slice(0, 120)),
          ),
        ).toEqual([]);
        await dialog.screenshot({ path: info.outputPath(name + '.png') });
      };
      await capture('sign');
      await expect(dialog.getByRole('checkbox')).toBeChecked();
      await button(t('active')).click();
      await expect(dialog.locator('.line')).toHaveCount(3);
      await capture('simultaneous');
      await button(t('jump', { number: 2 })).click();
      await expect(host).toHaveAttribute('data-jump', '2,2900,3000');
      await dialog
        .locator('header')
        .getByRole('button', { name: t('assign'), exact: true })
        .click();
      const assign = button(t('setGroup'));
      await assign.focus();
      await expectStableLayout(
        dialog,
        'header,footer,footer button',
        async () => {
          await assign.press('Enter');
          await expect(button(t('applyGroups'))).toBeEnabled();
          await expect(assign).toBeFocused();
        },
      );
      await button(t('nextCue')).click();
      await expect(dialog.getByRole('checkbox')).not.toBeChecked();
      await assign.click();
      await capture('speech');
      await button(t('applyGroups')).click();
      await expect(host).toHaveAttribute('data-closed', 'yes');
      const speech = { role: 'speech', group: 1, locked: false };
      expect(JSON.parse((await host.getAttribute('data-groups'))!)).toEqual([
        { role: 'sign', group: 2, locked: true },
        speech,
        speech,
      ]);
    });
  }
}

test('context selection spans styles, stages locks and cancels without publication', async ({
  page,
}) => {
  await page.goto('/tests/frontend/timing-groups/?selection');
  const host = page.locator('#test');
  await expect(page.getByLabel('Apply to')).toHaveValue('selection');
  await page.getByRole('button', { name: 'Assign', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(host).not.toHaveAttribute('data-groups', /.+/);
  await page.reload();
  await page.getByRole('button', { name: 'Assign', exact: true }).click();
  await page.getByRole('button', { name: 'Apply groups' }).click();
  const sign = { role: 'sign', group: 2, locked: true };
  expect(JSON.parse((await host.getAttribute('data-groups'))!)).toEqual([
    sign,
    null,
    sign,
  ]);
});
