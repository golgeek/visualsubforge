import { layoutLocales, localeText } from './locale-cases';
import { expect, test, type Locator } from '@playwright/test';

for (const locale of layoutLocales) {
  const text = localeText(locale);
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized commands ${locale} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const fr = locale === 'fr';
      const query = locale === 'pseudo' ? 'en&pseudo' : locale;
      await page.goto('/tests/frontend/action-discovery/?preview=' + query);
      const nav = page.locator('header.toolbar nav');
      const view = nav.locator('button').nth(3);
      await expect(view).toBeEnabled();
      const checkWidth = async (area: Locator) => {
        expect(
          await area.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
      };
      const capture = async (name: string) => {
        await page.screenshot({ path: info.outputPath(name + '.png') });
      };
      const dialog = page.locator('dialog[open]');
      const action = async (detail: string) => {
        await page
          .locator('#test')
          .evaluate(
            (el, action) =>
              el.dispatchEvent(
                new CustomEvent('fixture-action', { detail: action }),
              ),
            detail,
          );
        await expect(dialog).toBeVisible();
      };
      const close = async () => {
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(view).toBeEnabled();
      };
      await checkWidth(nav);
      const host = page.locator('#test');
      await expect(host).toHaveAttribute('data-label-updates', '1');
      await expect(host).toHaveAttribute(
        'data-view-title',
        (await view.innerText()).trim(),
      );
      await view.click();
      await expect(
        dialog.locator('[data-action="layoutTiming"]'),
      ).toHaveAttribute('aria-pressed', 'true');
      if (fr) await expect(dialog).toHaveAccessibleName(text.t('menus:View'));
      await checkWidth(dialog);
      await capture('menu');
      const layout = dialog.locator('[data-action="layoutTiming"]');
      await layout.focus();
      await expect(layout.locator('.check')).toBeInViewport({ ratio: 1 });
      await capture('checked');
      await close();
      const search = dialog.locator('input').first();
      await page.keyboard.press('Control+k');
      await expect(search).toBeFocused();
      const status = dialog.locator('[aria-live="polite"][aria-atomic="true"]');
      const checkEmpty = async (scale: string) => {
        await expect(status).toBeAttached();
        await expect(status).toBeEmpty();
        await search.fill('#99999999');
        const empty = text.t('shortcuts:empty');
        await expect(status).toHaveText(empty);
        const dismiss = dialog.getByRole('button', {
          name: text.t('shortcuts:close'),
          exact: true,
        });
        await expect(dismiss).toHaveAccessibleDescription(empty);
        await expect(search).toHaveAttribute(
          'aria-describedby',
          'palette-hints',
        );
        await expect(search).toBeFocused();
        await expect(search).not.toHaveAttribute('aria-activedescendant');
        await checkWidth(dialog.locator('.results'));
        await status.scrollIntoViewIfNeeded();
        await expect(status).toBeInViewport({ ratio: 1 });
        await capture('empty-' + scale);
        await search.clear();
        await expect(status).toBeEmpty();
      };
      await checkEmpty('base');
      const play = dialog.locator('[data-action="play"]');
      await search.fill('Pause / Resume');
      await expect(play).toBeDisabled();
      if (fr) await expect(play).toContainText(text.t('availability:media'));
      await search.fill('Enforce minimum gaps');
      const gaps = dialog.locator('[data-action="fixGaps"]');
      await expect(gaps).toBeEnabled();
      if (fr) {
        await search.fill(text.t('aliases:fixGaps')!);
        await expect(gaps).toHaveText(text.t('actions:fixGaps'));
      }
      await search.fill('playback');
      await checkWidth(dialog.locator('.results'));
      await capture('palette');
      await page.addStyleTag({
        content:
          'dialog :is(button, input, label, small, [aria-live], .shortcut-row, .note, strong),[role="tooltip"] {font-size:16px !important}',
      });
      await checkEmpty('large');
      await search.fill('Timing and Scene Settings');
      await expect(
        dialog.locator('[data-action="timingSettings"]'),
      ).toBeEnabled();
      await checkWidth(dialog.locator('.results'));
      await capture('larger');
      await close();
      await action('shortcutSheet');
      await search.fill('Split at Playhead');
      const split = dialog.locator('[data-action="splitCue"]');
      await expect(split).toContainText('Ctrl+Shift+K');
      if (fr) await expect(split).toContainText(text.t('actions:splitCue'));
      await checkWidth(dialog);
      const nativeLabel = await host.getAttribute('data-split-title');
      expect(nativeLabel).toBeTruthy();
      await expect(split).toContainText(nativeLabel!);
      await capture('sheet');
      await close();
      const tooltip = page.getByRole('tooltip');
      await page
        .locator('[data-tooltip-action="splitCue"]')
        .first()
        .dispatchEvent('pointerenter');
      await expect(tooltip).toContainText('Ctrl+Shift+K');
      if (fr) await expect(tooltip).toContainText(text.t('actions:splitCue'));
      await capture('tooltip');
      await expect(tooltip).toBeInViewport({ ratio: 1 });
      await page
        .locator('[data-tooltip-action="splitCue"]')
        .first()
        .dispatchEvent('pointerleave');
      await action('settings');
      const sidebar = dialog.locator('nav');
      const sidebarWidth = () =>
        sidebar.evaluate((el) => el.getBoundingClientRect().width);
      const initialWidth = await sidebarWidth();
      await dialog
        .getByRole('button', { name: text.t('shortcuts:title') })
        .first()
        .click();
      const panel = dialog.locator(
        'section[aria-labelledby="shortcuts-settings-title"]',
      );
      const filter = panel.locator('input[type=search]');
      await expect(filter).toBeEnabled();
      await checkWidth(sidebar);
      expect(await sidebarWidth()).toBe(initialWidth);
      const preset = panel.getByRole('combobox');
      await expect(preset).toHaveAttribute(
        'title',
        await preset.locator('option:checked').innerText(),
      );
      await filter.fill('shift / align');
      const row = panel.locator('[data-shortcut-action="shiftCues"]');
      const binding = row.locator('input').first();
      await expect(binding).toHaveValue('CmdOrCtrl+D');
      await checkWidth(dialog.locator('.settings-content'));
      await capture('preset');
      await binding.focus();
      await row.locator('strong').scrollIntoViewIfNeeded();
      await checkWidth(row);
      await capture('binding');
      await binding.fill('CmdOrCtrl+Shift+D');
      await binding.press('Tab');
      const conflict = dialog.getByRole('alert');
      await expect(conflict).toBeVisible();
      if (fr) await expect(conflict).toContainText(text.t('actions:deleteCue'));
      await conflict.scrollIntoViewIfNeeded();
      await expect(
        dialog.locator('.footer-actions button').last(),
      ).toBeInViewport({ ratio: 1 });
      await expect(conflict).toBeInViewport({ ratio: 1 });
      await expect(host).toHaveAttribute('data-label-updates', '1');
      await capture('conflict');
      await checkWidth(dialog.locator('.settings-content'));
    });
  }
}
