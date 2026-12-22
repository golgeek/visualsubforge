import { expectStableLayout } from './stable-layout';
import { layoutLocales, localeText } from './locale-cases';
import { expect, test } from '@playwright/test';
for (const language of layoutLocales) {
  const text = localeText(language);
  const fr = language === 'fr';
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized editor navigation ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/version-comparison/?removalLanguage=' + query,
      );
      await page.locator('[data-cue-id="4"] .removed-tag').click();
      const nav = page.locator('.editor .removal-nav');
      await expect(nav).toBeVisible();
      await nav.locator('button').last().click();
      await expect(nav.locator('button').last()).toBeDisabled();
      await expect(nav).toContainText(
        text.t('editor:position', { number: 3, total: 3 }),
      );
      await nav.screenshot({ path: info.outputPath('navigation.png') });
      await nav.locator('button').first().click();
      await expect(nav.locator('button').first()).toBeDisabled();
      await page.addStyleTag({
        content: '.removal-nav, .removal-nav button {font-size:16px!important}',
      });
      await expect
        .poll(() =>
          nav.evaluate(
            (element) =>
              element.getBoundingClientRect().height <=
              element.parentElement!.clientHeight,
          ),
        )
        .toBe(true);
      await nav.screenshot({ path: info.outputPath('navigation-large.png') });
      await page.goto(
        '/tests/frontend/cue-editor/?groupMenu&editorVtt&language=' + query,
      );
      const bar = page.locator('.editorbar');
      await expect(bar.locator('small')).toHaveAttribute(
        'title',
        text.t('editor:vttHelp'),
      );
      await page.locator('[data-cue-id="1"]').dblclick();
      const start = bar.locator('input').first();
      await expect(start).toHaveValue('00:00:01,000');
      await bar.locator('.field button').nth(1).click();
      await expect(start).toHaveValue('00:00:01,040');
      await expect(page.locator('.editorfooter')).toContainText(
        fr ? text.t('editor:unsaved') : /Unsaved changes|UUnsaaveed chaangees/,
      );
      await bar.screenshot({ path: info.outputPath('vtt.png') });
      await start.fill('invalid');
      await expect(page.locator('#cue-commit-error')).toContainText(
        text.t('editor:timeFormat'),
      );
      await page.locator('.editorfooter button').last().click();
      await expect(start).toHaveValue('invalid');
      await start.press('Escape');
      await expect(start).toHaveValue('invalid');
      await page
        .getByRole('button', { name: text.t('editor:discard'), exact: true })
        .click();
      await expect(start).toHaveValue('00:00:01,040');
    });
    test(`localized cue editor ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const url =
        '/tests/frontend/cue-editor/?groupMenu&editorMetrics&language=' + query;
      await page.goto(url);
      const panel = page.locator('.editor.panel');
      const host = page.locator('#test');
      const ready = async () => {
        await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
        await page.locator('[data-cue-id="3"]').dblclick();
        await expect(panel.locator('.cue-metrics')).toBeVisible();
        await expect(panel.locator('.issue-strip [aria-pressed]')).toHaveCount(
          3,
        );
        await expect(
          panel.getByRole('button', {
            name: text.t('issues:showAll', { total: 5 }),
          }),
        ).toContainText('2');
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
      };
      await ready();
      const subtitle = panel.locator('textarea');
      await expect(subtitle).toHaveAttribute('lang', '');
      await expect(subtitle).toHaveAccessibleName(text.t('editor:text'));
      const start = panel.locator('input').first();
      const capture = async (name: string) => {
        await panel.screenshot({ path: info.outputPath(name + '.png') });
        for (const box of [
          '.editorbar',
          '.quality-readout',
          '.issue-strip',
          '.chips',
          '.detail',
          '.metric-slot',
          '.editorfooter',
        ]) {
          const size = await panel.locator(box).evaluate((e) => ({
            overflow: e.scrollWidth - e.clientWidth,
            vertical: e.scrollHeight - e.clientHeight,
          }));
          expect(size.overflow, box).toBeLessThanOrEqual(1);
          expect(size.vertical, box).toBeLessThanOrEqual(1);
        }
      };
      await expect(subtitle).toHaveValue('Five issues');
      if (fr) {
        await expect(subtitle).toHaveAccessibleName(text.t('editor:text'));
        await expect(start).toHaveAccessibleName(text.t('editor:cueStart'));
        await expect(panel.locator('.cue-metrics')).toContainText(
          text.t('editor:summary', {
            characters: text.t('editor:characters', { count: 11 }),
            lines: text.t('editor:lines', { count: 1 }),
            longest: 11,
          }),
        );
      }
      const detail = panel.locator('.issue-strip .detail span');
      await expect(detail).toContainText(
        text.t('findings:atMost', { value: 20 }),
      );
      await expect(detail).toContainText(
        text.t('findings:below', { value: 35 }),
      );
      await capture('rest');
      await panel
        .getByRole('button', { name: text.t('issues:allDetails') })
        .click();
      const dialog = page.locator('dialog[open]');
      await expect(dialog.locator('li')).toHaveCount(5);
      const review = async (prefix: string) => {
        const items = dialog.locator('li');
        const speed = items.first();
        await expect(speed).toContainText(
          text.t('findings:maximumCps', { value: 20 }),
        );
        await expect(speed).toContainText(
          text.t('findings:belowRs', { value: 35 }),
        );
        await expect(speed).toContainText(text.t('findings:why_rs_high'));
        await expect(
          items.filter({ hasText: text.t('issues:line_length') }),
        ).toContainText(text.t('findings:why_preferred'));
        await expect(items.last()).toContainText(
          text.t('findings:why_overlap'),
        );
        for (const [key, item] of [
          ['issues', speed],
          ['overlap', items.last()],
        ] as const) {
          await item.evaluate((el) => el.scrollIntoView({ block: 'start' }));
          await expect(item).toBeInViewport();
          await expect(dialog.locator('footer button').last()).toBeInViewport();
          expect(
            await dialog.evaluate((el) =>
              [el, ...el.querySelectorAll('ol, li, button')].every(
                (item) => item.scrollWidth <= item.clientWidth + 1,
              ),
            ),
          ).toBe(true);
          await dialog.screenshot({
            path: info.outputPath(prefix + key + '.png'),
          });
        }
      };
      await review('');
      await expect(dialog.locator('footer button').last()).toBeInViewport();
      await dialog.press('Escape');
      await expect(
        panel.getByRole('button', { name: text.t('issues:allDetails') }),
      ).toBeFocused();
      const invalidTime = async (name: string) => {
        // After closing the details dialog WebKit can still be scrolling
        // back to the launcher. Start measuring with the time field in view.
        await start.evaluate((el) =>
          el.scrollIntoView({ block: 'center', behavior: 'instant' }),
        );
        await start.focus();
        await expect(start).toBeInViewport({ ratio: 1 });
        const fixed =
          '.editorbar, .quality-readout, textarea, .editorfooter, .editorfooter > button';
        const message = panel.locator('#cue-commit-error');
        await expectStableLayout(panel, fixed, async () => {
          await start.fill('00:63:00,000');
          await expect(message).toHaveText(text.t('editor:timeRange'));
          await expect(start).toBeFocused();
          await expect(panel.locator('.cue-metrics')).toBeHidden();
          expect(
            await message.evaluate((el) => el.scrollHeight - el.clientHeight),
          ).toBeLessThanOrEqual(1);
        });
        await capture(name);
      };
      await invalidTime('invalid');
      await start.press('Escape');
      await expect(start).toHaveValue('00:63:00,000');
      await panel
        .getByRole('button', { name: text.t('editor:discard'), exact: true })
        .click();
      await expect(start).toHaveValue('00:00:09,000');
      await subtitle.fill('Bonjour <i>Montréal</i> !');
      await subtitle.press('Tab');
      const undo = panel.locator('.editorfooter button').nth(3);
      await expect(undo).toBeEnabled();
      await expect(panel.locator('.editorfooter')).toContainText(
        fr ? text.t('editor:unsaved') : /Unsaved changes|UUnsaaveed chaangees/,
      );
      await undo.click();
      await expect(subtitle).toHaveValue('Five issues');
      await page.goto(url + '&assAudition');
      await ready();
      await page.addStyleTag({
        content:
          '.editor :is(button, span, strong, select, small, label, input), dialog[open] {font-size:16px!important} .editor textarea {font-size:20px!important}',
      });
      await expect(panel.locator('.editorbar small')).toContainText('\\N');
      const style = panel.getByRole('combobox', {
        name: text.t('editor:cueStyle'),
        exact: true,
      });
      await expect(style).toHaveAttribute(
        'title',
        text.t('editor:undefinedStyle', { name: await style.inputValue() }),
      );
      expect(
        await style.evaluate((select: HTMLSelectElement) => {
          const ctx = document.createElement('canvas').getContext('2d')!;
          ctx.font = getComputedStyle(select).font;
          return select.clientWidth - ctx.measureText(select.title).width;
        }),
      ).toBeGreaterThan(16);
      await capture('large');
      await panel
        .getByRole('button', { name: text.t('issues:allDetails') })
        .click();
      await expect(dialog.locator('li')).toHaveCount(5);
      await expect(dialog.locator('footer button').last()).toBeInViewport();
      await review('large-');
      await dialog.locator('footer button').last().click();
      await expect(dialog).toHaveCount(0);
      await invalidTime('invalid-large');
    });
  }

  // A height change as the issue buttons appear resizes the waveform.
  // That cancels an in-progress timing gesture before the second key event.
  for (const width of [800, 850]) {
    test(`localized issue buttons preserve held timing at ${width}px in ${language}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(
        '/tests/frontend/cue-editor/?groupMenu&assAudition&metricLayout=' +
          (width === 800 ? 'minimum' : 'narrow') +
          '&language=' +
          query,
      );
      const host = page.locator('#test');
      await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      await page.locator('[data-cue-id="2"]').dblclick();
      await page.locator('.boundary').first().focus();
      await page.keyboard.down('ArrowLeft');
      await expect(host).toHaveAttribute('data-metric-requests', '1');
      await expect(
        page
          .locator('.editor .chips')
          .getByRole('button', { name: text.t('issues:allDetails') }),
      ).toBeVisible();
      await expect(page.locator('.timing-rs')).toBeVisible();
      await page.keyboard.down('ArrowLeft');
      await expect(host).toHaveAttribute('data-metric-requests', '2');
      await expect(page.locator('.timing-rs')).toBeVisible();
      await page.keyboard.press('Escape');
      await page.keyboard.up('ArrowLeft');
      await expect(page.locator('.editorbar input').first()).toHaveValue(
        '00:00:05,000',
      );
    });
  }
}
