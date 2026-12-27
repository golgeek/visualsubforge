import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'plugins');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`VSS actions ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const dialog = page.getByRole('dialog');
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const url = '/tests/frontend/plugins/?vssFolder&hooks&language=' + query;
      const photo = async (name: string, area: Locator) => {
        await area.scrollIntoViewIfNeeded();
        await area.screenshot({ path: info.outputPath(name + '.png') });
        expect
          .soft(
            await area.evaluate((el) => el.scrollWidth - el.clientWidth),
            name,
          )
          .toBeLessThanOrEqual(1);
      };
      const enlarge = async () => {
        await page.addStyleTag({
          content:
            'dialog :is(button,input,select,p,strong,h4,.action-picker){font-size:16px!important}',
        });
        await page.evaluate(() => document.fonts.ready);
      };
      const original = 'Adjust selection start';
      const labels = [
        t('hookSplit'),
        t('hookStart'),
        t('hookEnd'),
        t('hookModified'),
        original,
      ];
      for (const [stale, key] of [
        ['group', 'selectionSingle'],
        ['text', 'selectionChanged'],
      ] as const) {
        await page.goto(url + '&staleSelection=' + stale);
        await button(t('run')).click();
        const actions = dialog.getByRole('combobox', { name: t('picker') });
        await actions.selectOption('CustomStart');
        await button(t('previewAction')).click();
        const warning = dialog.getByRole('alert').filter({
          hasText: t(key, { title: t('title') }),
        });
        await expect(warning).toBeVisible();
        await expect(host).toHaveAttribute('data-starts', '1');
        await photo(stale, warning);
        await enlarge();
        await photo('large-' + stale, warning);
      }
      await page.goto(url + '&delayed');
      await expect(button(t('run'))).toBeEnabled();
      await enlarge();
      await photo('run', button(t('run')).locator('..'));
      await button(t('run')).click();
      const picker = dialog.getByRole('combobox', { name: t('picker') });
      const automatic = dialog.getByRole('checkbox', {
        name: t('automatic'),
        exact: true,
      });
      await expect(picker.locator('option')).toHaveText([
        t('chooseAction'),
        ...labels,
      ]);
      await expect(automatic).toHaveCount(0);
      await expect(button(t('previewAction'))).toBeDisabled();
      await picker.selectOption('OnRangeStartDblClick');
      await photo('picker', picker.locator('../..'));
      await expectStableLayout(
        picker.locator('../..'),
        'button,select',
        async () => {
          await picker.selectOption('OnSubtitleModification');
          await expect(picker).toHaveAttribute('title', t('hookModified'));
        },
      );
      const caption = dialog.locator('.action-picker span span');
      await expect(caption).toHaveText(t('hookModified'));
      expect(
        await caption.evaluate((el) => el.scrollHeight - el.clientHeight),
      ).toBeLessThanOrEqual(1);
      await photo('long', picker.locator('..'));
      for (const [id, label] of [
        ['OnRangeStartDblClick', t('hookStart')],
        ['CustomStart', original],
      ] as const) {
        await picker.selectOption(id);
        const preview = button(t('previewAction'));
        await preview.scrollIntoViewIfNeeded();
        const result = dialog.locator('.general');
        await expectStableLayout(
          dialog.locator('.run-controls'),
          'select,button',
          async () => {
            await preview.click();
            await expect(host).toHaveAttribute('data-action', id);
            await expect(result).toHaveCount(0);
            await expect(picker).toBeDisabled();
            await expect(automatic).toHaveCount(0);
            await expect(dialog.getByRole('status')).toHaveText(t('preparing'));
            await dialog.screenshot({ path: info.outputPath('waiting.png') });
            await host.evaluate((el) =>
              el.dispatchEvent(new Event('finish-preview')),
            );
            await expect(result.locator('h4')).toHaveText(
              t('preview', { action: label }),
            );
          },
        );
        await expect(result.locator('.status-text')).toHaveText(
          'Selected cues: 1',
        );
        await photo(id, result);
      }
      await page.goto(url + '&compact');
      await expect(dialog).toHaveAccessibleName(
        t('preview', { action: t('hookStart') }),
      );
      await photo('compact', dialog);
      await enlarge();
      await photo('header', dialog.locator('header'));
      await photo('restore', button(t('restoreGesture')));
      await photo('draft', dialog.getByText(t('draftPreviewHint')));
      const apply = button(t('draftPreview'));
      await apply.scrollIntoViewIfNeeded();
      await photo('bottom', dialog);
      await apply.click();
      await expect(host).toHaveAttribute('data-action', 'OnRangeStartDblClick');
      await expect(button(t('applyAll'))).toBeEnabled();
      await photo('ready', dialog.locator('header'));
      await page.goto(url + '&palette');
      const search = dialog.locator('input');
      await expect(search).toBeFocused();
      await enlarge();
      await search.fill('Été & Tools');
      const entries = dialog.locator('[id^=palette-plugin-]');
      await expect(entries).toHaveCount(5);
      for (const [index, label] of labels.entries())
        await expect(entries.nth(index)).toContainText(label);
      await photo('palette', entries.nth(3));
      await search.fill(original);
      await expect(entries).toHaveCount(2);
      await expect(entries.first()).toContainText(t('hookStart'));
      await expect(entries.last()).toContainText(original);
      await photo('search', entries.first());
      await search.fill(t('hookStart'));
      await entries.first().click();
      await expect(host).toHaveAttribute('data-action', 'OnRangeStartDblClick');
      await page.goto('/tests/frontend/appearance/?hooks&preview=' + query);
      await page
        .getByRole('button', { name: text.t('shortcuts:title'), exact: true })
        .click();
      const panel = page.locator(
        'section[aria-labelledby="shortcuts-settings-title"]',
      );
      const filter = panel.getByRole('searchbox');
      await enlarge();
      await filter.fill(original);
      const rows = panel.locator('.plugin-row');
      await expect(rows).toHaveCount(2);
      await expect(rows.first().locator('strong')).toContainText(
        t('hookStart'),
      );
      await expect(rows.last().locator('strong')).toContainText(original);
      await expect(rows.first().getByRole('textbox')).toHaveValue('F8');
      await photo('binding', rows.first().locator('strong'));
      await filter.fill(t('hookModified'));
      await expect(rows).toHaveCount(1);
      await photo('modified', rows.first().locator('strong'));
    });
  }
}
