import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';
for (const lang of layoutLocales) {
  const t = localeText(lang).getFixedT(null, 'styles');
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(
      'Review linked motion ' + lang + ' ' + width,
      async ({ page }, info) => {
        await page.setViewportSize({ width, height });
        await page.goto(
          '/tests/frontend/motion/?language=' +
            (lang === 'pseudo' ? 'en&pseudo' : lang),
        );
        const dialog = page.getByRole('dialog', { name: t('motionTitle') });
        const apply = dialog.getByRole('button', { name: t('motionApply') });
        await expect(dialog.locator('svg circle')).toHaveAttribute('cx', '295');
        await expect(apply).toBeDisabled();
        await dialog.getByLabel(t('motionClip')).check();
        await dialog.getByLabel('X2', { exact: true }).fill('420');
        const roll = dialog.getByLabel(t('motionRoll'));
        await roll.focus();
        await expectStableLayout(
          dialog,
          'header button,footer button',
          async () => {
            await roll.fill('7.5');
            await expect(roll).toBeFocused();
          },
        );
        await dialog.locator('.stack input').check();
        const confirm = dialog.getByLabel(t('motionConfirm'));
        await confirm.check();
        await expect(apply).toBeEnabled();
        await dialog.getByLabel(t('motionPitch')).fill('15');
        await expect(confirm).not.toBeChecked();
        await expect(apply).toBeDisabled();
        await confirm.check();
        expect(
          await dialog.evaluate((el) =>
            [
              el,
              ...el.querySelectorAll(
                'header,footer,.body,.review,fieldset,button',
              ),
            ]
              .filter((e) => e.scrollWidth > e.clientWidth + 1)
              .map((e) => e.tagName),
          ),
        ).toEqual([]);
        await dialog.screenshot({ path: info.outputPath('motion.png') });
        await apply.press('Enter');
        const data = await page.locator('#test').getAttribute('data-edit');
        expect(JSON.parse(data!)).toMatchObject({
          id: 5,
          motion: { clip: [0, 0, 420, 360], rotation: 7.5, pitch: 15 },
          links: [4],
        });
      },
    );
  }
}
test('Protect conflicting transforms', async ({ page }) => {
  const t = localeText('en').getFixedT(null, 'styles');
  await page.goto('/tests/frontend/motion/?language=en&conflict');
  await expect(page.getByText(t('motionUnsupported'))).toBeVisible();
  await expect(
    page.getByRole('button', { name: t('motionApply') }),
  ).toBeDisabled();
});

test('Rotation keeps style placement implicit', async ({ page }) => {
  const t = localeText('en').getFixedT(null, 'styles');
  await page.goto('/tests/frontend/motion/?language=en&implicit');
  await page.getByLabel(t('motionRoll')).fill('15');
  await page.getByRole('button', { name: t('motionApply') }).click();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-edit',
    /"start":null.*"rotation":15/,
  );
});
