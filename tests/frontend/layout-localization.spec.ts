import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const ui = localeText(language);
  const t = ui.getFixedT(null, 'layout');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized layout ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto('/tests/frontend/arrange-panels/?language=' + query);
      const host = page.locator('#test');
      await expect(host).toHaveAttribute('data-ready', 'true');
      const command = async (name: string) => {
        await expect(page.locator('main')).toHaveAttribute(
          'aria-busy',
          'false',
        );
        await host.evaluate(
          (el, detail) =>
            el.dispatchEvent(new CustomEvent('command', { detail })),
          name,
        );
      };
      const capture = async (area: Locator, key: string) => {
        await expect(area).toBeVisible();
        expect(
          await area.evaluate((el) =>
            [el, ...el.querySelectorAll('button,.row,.controls,footer')]
              .filter((n) => n.scrollWidth > n.clientWidth + 1)
              .map((n) => n.textContent),
          ),
        ).toEqual([]);
        await area.screenshot({ path: info.outputPath(key + '.png') });
      };
      const large = () =>
        page.addStyleTag({
          content:
            'dialog,dialog :is(label,button,input,select,p,strong){font-size:16px!important}',
        });
      const top = async (area: Locator) =>
        area.evaluate((el) => (el.scrollTop = 0));
      await command('layoutOptions');
      const picker = page.getByRole('dialog', { name: t('picker') });
      await expect(picker.locator('.presets button')).toHaveText(
        (
          [
            'layoutTiming',
            'layoutEditorAbove',
            'layoutReview',
            'layoutTranslation',
            'layoutBigPicture',
          ] as const
        ).map((action) => ui.t(`actions:${action}`)),
      );
      await expect(picker.locator('[aria-pressed=true]')).toHaveText(
        ui.t('actions:layoutTiming'),
      );
      await capture(picker, 'presets');
      const cancel = picker.getByRole('button', {
        name: ui.t('workspace:cancel'),
      });
      const style = await large();
      await cancel.scrollIntoViewIfNeeded();
      await capture(picker, 'presets-large');
      await cancel.click();
      await expect(picker).toBeHidden();
      await style.evaluate((el) => el.parentNode?.removeChild(el));
      await command('arrangePanels');
      const dialog = page.getByRole('dialog', { name: t('title') });
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const save = button(t('save'));
      await expect(save).toBeDisabled();
      await capture(dialog, 'overview');
      const controls = dialog.locator('.controls select');
      const video = dialog.locator('[data-panel=video]');
      await expect(video).toHaveAccessibleName(
        t('place', { source: t('panel_waveform'), target: t('panel_video') }),
      );
      if (width === 1100) {
        // A 720px Linux window can leave just 693px below native chrome.
        await page.setViewportSize({ width, height: 693 });
        await expect(page.locator('.workspace')).toHaveCSS('height', '633px');
        const first = dialog.locator('.tiles button').first();
        await video.click();
        await expect(first).toHaveAttribute('data-panel', 'video');
        await capture(dialog, 'swapped');
        await video.click();
        await expect(first).toHaveAttribute('data-panel', 'waveform');
        await page.setViewportSize({ width, height });
      } else {
        await capture(dialog.locator('.controls'), 'controls');
        await capture(dialog.locator('.row').first(), 'slots');
      }
      const alert = dialog.getByRole('alert');
      await controls.first().selectOption('editor');
      await controls.last().selectOption('beside');
      await video.scrollIntoViewIfNeeded();
      const fixed =
        '.controls select,.tiles button,footer button,.remember input';
      await expectStableLayout(dialog, fixed, async () => {
        await video.click();
        await expect(alert).toHaveText(t('full'));
      });
      await controls.first().selectOption('transport');
      await dialog.locator('[data-panel=editor]').click();
      const available = await page
        .locator('.workspace')
        .evaluate((el) => el.clientWidth - 16);
      await expect(alert).toHaveText(
        t('needWidth', { required: 1806, available }),
      );
      await dialog.locator('footer').scrollIntoViewIfNeeded();
      await capture(dialog, 'refusal');
      await button(t('done')).click();
      await expect(dialog).toBeHidden();
      await command('saveProject');
      await page
        .locator('dialog[open] form')
        .evaluate((el) => (el as HTMLFormElement).requestSubmit());
      await expect(page.locator('dialog[open] form')).toHaveCount(0);
      await command('arrangePanels');
      const remember = dialog.getByRole('checkbox', { name: t('remember') });
      await expect(remember).toBeEnabled();
      await expect(dialog.getByText(t('userHint'))).toBeVisible();
      await remember.scrollIntoViewIfNeeded();
      await expectStableLayout(dialog, fixed, async () => {
        await remember.check();
        await expect(dialog.getByText(t('projectHint'))).toBeVisible();
        await expect(dialog.getByText(t('userHint'))).toBeHidden();
      });
      await capture(dialog, 'scope');
      await save.scrollIntoViewIfNeeded();
      await expectStableLayout(dialog, fixed, async () => {
        await save.click();
        await expect(dialog.locator('.feedback [role=status]')).toHaveText(
          t('saved'),
        );
      });
      await capture(dialog, 'saved');
      await large();
      await top(dialog);
      await capture(dialog, 'large');
      await capture(dialog.locator('.row').first(), 'slots-large');
      await capture(dialog.locator('.hidden'), 'hidden-large');
      await save.scrollIntoViewIfNeeded();
      await capture(dialog, 'saved-large');
    });
  }
}

test('Done commits the final preview bounds when the narrower waveform toolbar wraps', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 695 });
  await page.goto('/tests/frontend/arrange-panels/?language=fr');
  const host = page.locator('#test');
  await expect(host).toHaveAttribute('data-ready', 'true');
  // Force the additional toolbar space independently of the host font metrics.
  await page.addStyleTag({
    content:
      '@container (width < 450px) { .wave .panelbar { min-height: 100px !important } }',
  });
  await page.evaluate(() => document.fonts.ready);
  await host.evaluate((el) =>
    el.dispatchEvent(new CustomEvent('command', { detail: 'arrangePanels' })),
  );
  const dialog = page.getByRole('dialog', {
    name: localeText('fr').t('layout:title'),
  });
  const done = dialog.getByRole('button', {
    name: localeText('fr').t('layout:done'),
    exact: true,
  });
  await expect(done).toBeEnabled();
  // Observe the first moment Done is available, before WebDriver can wait
  // through an extra ResizeObserver delivery and conceal a stale measurement.
  const before = await done.evaluate(
    (button) =>
      new Promise<DOMRectInit>((resolve, reject) => {
        const dialog = button.closest('dialog')!;
        const observer = new MutationObserver(() => {
          const error = dialog.querySelector('[role=alert]');
          if (error) {
            observer.disconnect();
            reject(new Error(error.textContent ?? 'Swap failed'));
            return;
          }
          if (
            button.hasAttribute('disabled') ||
            !dialog.querySelector(
              '.tiles button:first-child[data-panel="video"]',
            )
          )
            return;
          observer.disconnect();
          resolve(
            document
              .querySelector('.video-space')!
              .getBoundingClientRect()
              .toJSON(),
          );
          (button as HTMLButtonElement).click();
        });
        observer.observe(dialog, {
          attributes: true,
          childList: true,
          subtree: true,
        });
        dialog
          .querySelector<HTMLButtonElement>('[data-panel="video"]')!
          .click();
      }),
  );
  await expect(dialog).toBeHidden();
  await expect(page.locator('.wave .panelbar')).toHaveCSS(
    'min-height',
    '100px',
  );
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const after = await page
    .locator('.video-space')
    .evaluate((el) => el.getBoundingClientRect().toJSON());
  expect(after).toEqual(before);
});
