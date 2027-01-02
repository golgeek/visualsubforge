import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const mode of ['tags', 'master']) {
  test(`Placement ${mode}: allow direct editing, even after switching cues`, async ({
    page,
  }) => {
    await page.goto(`/tests/frontend/placement/?language=en&${mode}`);
    const opt = page.getByRole('checkbox', { name: /Use extended SRT/ });
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const board = button('Move subtitle anchor');
    await expect(board).toBeEnabled({ timeout: 4000 });
    if (mode === 'tags') await expect(opt).toBeChecked();
    else await expect(opt).toHaveCount(0);
    await button('Next cue on this frame').click();
    if (mode === 'tags') {
      await expect(opt).not.toBeChecked();
      await expect(board).toBeDisabled();
      await page.locator('dialog header select').selectOption('0');
      await expect(opt).toBeChecked();
    } else await expect(opt).toHaveCount(0);
    await button('Bottom right').click();
    await button('Apply placement').click();
    await expect(page.locator('#test')).toHaveAttribute(
      'data-edit',
      /"extended":true/,
    );
  });
}
for (const lang of layoutLocales) {
  const t = localeText(lang).getFixedT(null, 'styles');
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(
      'Place on a paused wide frame ' + lang + ' ' + width,
      async ({ page }, info) => {
        await page.setViewportSize({ width, height });
        await page.goto(
          '/tests/frontend/placement/?language=' +
            (lang === 'pseudo' ? 'en&pseudo' : lang),
        );
        const dialog = page.getByRole('dialog', { name: t('placeTitle') });
        const button = (name: string) =>
          dialog.getByRole('button', { name, exact: true });
        const board = button(t('placeDrag'));
        const ext = dialog.getByRole('checkbox', { name: t('placeExtended') });
        await expect(dialog.locator('.caption')).toContainText(t('placeImage'));
        await expect(board).toBeDisabled();
        await ext.check();
        await button(t('bottomRight')).click();
        await expect(board).toBeEnabled();
        const coord = (axis: string) =>
          dialog.getByRole('spinbutton', { name: axis, exact: true });
        if (width > 500) {
          await dialog.getByRole('checkbox', { name: t('placeSnap') }).check();
          const rect = await board.boundingBox();
          if (!rect) throw new Error('No picture');
          expect(rect.width / rect.height).toBeCloseTo(16 / 9, 2);
          await expectStableLayout(
            dialog,
            '.picture,footer button',
            async () => {
              await page.mouse.move(
                rect.x + rect.width / 2,
                rect.y + rect.height / 2,
              );
              await page.mouse.down();
              await page.mouse.move(
                rect.x + rect.width * 0.9375,
                rect.y + rect.height * 0.9375,
                { steps: 6 },
              );
              await page.mouse.up();
            },
          );
        } else {
          await coord('X').fill('360');
          await coord('Y').fill('270');
          await coord('Y').press('Tab');
        }
        await expect(coord('X')).toHaveValue('360');
        await expect(coord('Y')).toHaveValue('270');
        await board.press('Shift+ArrowLeft');
        await expect(coord('X')).toHaveValue('350');
        await board.press('Shift+ArrowRight');
        await expect(button(t('placeCycle'))).toBeDisabled();
        await dialog.screenshot({ path: info.outputPath('position.png') });
        expect(
          await dialog
            .locator('.scroll')
            .evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
        await button(t('placeApply')).click();
        const edit = await page.locator('#test').getAttribute('data-edit');
        expect(JSON.parse(edit!)).toMatchObject({
          cueId: 1,
          placement: { extended: true, anchor: 3, point: [360, 270] },
        });
      },
    );
  }
}
test('An animated sign stays protected and the other active cues remain reachable', async ({
  page,
}) => {
  const t = localeText('en').getFixedT(null, 'styles');
  await page.goto('/tests/frontend/placement/?language=en&ass&conflict');
  await expect(page.getByRole('status')).toHaveText(t('placeMoving'));
  await page.getByRole('button', { name: t('placeCycle') }).click();
  await page.getByRole('spinbutton', { name: t('placeLayer') }).fill('4');
  await page.getByRole('spinbutton', { name: t('placeLayer') }).press('Tab');
  await page.keyboard.press('Escape');
  await expect(page.locator('#test')).toHaveAttribute('data-closed', 'yes');
  await expect(page.locator('#test')).not.toHaveAttribute('data-edit');
});

test('Nine configurable anchors respect focus and retain grid nudges', async ({
  page,
}) => {
  const t = localeText('en').getFixedT(null, 'styles');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await page.goto('/tests/frontend/placement/?language=en');
  await page.getByLabel(t('placeExtended')).check();
  await button(t('placeDrag')).focus();
  for (let n = 1; n <= 9; n++) {
    await page.keyboard.press(String(n));
    await expect(
      page.locator('.anchors button[aria-pressed=true]'),
    ).toHaveAttribute('title', new RegExp(' · ' + n + '$'));
  }
  await page.getByText(t('anchorKeys')).click();
  await page.getByRole('combobox', { name: t('bottomLeft') }).selectOption('A');
  await page.reload();
  await page.getByLabel(t('placeExtended')).check();
  await button(t('placeDrag')).focus();
  await page.keyboard.press('a');
  await expect(button(t('bottomLeft'))).toHaveAttribute('aria-pressed', 'true');
  const x = page.getByRole('spinbutton', { name: 'X', exact: true });
  await x.focus();
  await page.keyboard.press('9');
  await expect(button(t('bottomLeft'))).toHaveAttribute('aria-pressed', 'true');
});
