import { layoutLocales, localeText } from './locale-cases';
import { expect, test, type Locator } from '@playwright/test';

async function fits(area: Locator) {
  await expect(area).toBeVisible();
  expect(
    await area.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
}
for (const language of layoutLocales) {
  const text = localeText(language);
  const fr = language === 'fr';
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized playback ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const url = '/tests/frontend/fast-editing/?preview=' + query;
      const transport = page.locator('.transport');
      const video = page.locator('.video-panel');
      const diagnostics = page.locator('.diagnostics');
      const capture = async (area: Locator, key: string) => {
        await fits(area);
        if (area === transport) {
          await expect
            .poll(() =>
              area.evaluate((el) => el.scrollHeight - el.clientHeight),
            )
            .toBeLessThanOrEqual(1);
          await expect
            .poll(() =>
              area.evaluate((el) => {
                const table = document.querySelector('.list-controls');
                if (!table) return Infinity;
                return (
                  el.getBoundingClientRect().bottom -
                  table.getBoundingClientRect().top
                );
              }),
            )
            .toBeLessThanOrEqual(1);
        }
        await area.screenshot({ path: info.outputPath(key + '.png') });
      };
      const large = () =>
        page.addStyleTag({
          content: `
        .transport :is(label,span:not(.sr-only),b,output,select),.diagnostics,.diagnostics :is(strong,button,select),.video-panel :is(strong,p) {
          font-size:16px !important;
        }`,
        });
      await page.goto(url);
      const pause = transport
        .locator('.controls')
        .first()
        .locator('button')
        .first();
      await expect(pause).toBeEnabled();
      await expect(transport.locator('output')).toHaveText('00:00:05,000');
      const tracks = transport.getByRole('combobox');
      if (fr) {
        await expect(tracks).toHaveAccessibleName(text.t('playback:track'));
        await expect(
          transport.locator('.cue-operationbar'),
        ).toHaveAccessibleName(text.t('operations:title'));
        await expect(
          transport.locator('.cue-operationbar').locator('button').first(),
        ).toHaveAccessibleName(text.t('operations:createCue'));
        await expect(video.getByRole('slider')).toHaveAccessibleName(
          text.t('playback:scrub'),
        );
        await expect(video.getByRole('slider')).toHaveAttribute(
          'aria-valuetext',
          text.t('playback:position', { seconds: '5.00' }),
        );
        await expect(transport).toContainText(text.t('playback:changes'));
      }
      await capture(transport, 'transport');
      if (width === 1100) {
        // Linux window decorations leave a 693 px client at 1100 × 720.
        await page.setViewportSize({ width, height: 693 });
        await capture(transport, 'decorated');
        // The native swap has 617 px after chrome and padding. Its waveform,
        // editor, cue list and splitters reserve 144 + 237 + 160 + 12 px.
        const remaining = 617 - (144 + 237 + 160 + 12);
        expect(
          await transport.locator('.strip').evaluate((el) => el.clientHeight),
        ).toBeLessThanOrEqual(remaining);
        await page.setViewportSize({ width, height });
      }
      await tracks.selectOption('2');
      await expect(tracks).toHaveValue('2');
      await expect(tracks.locator('option:checked')).toHaveText('日本語');
      await pause.click();
      await expect(pause).toHaveAccessibleName(text.t('playback:resume'));
      await large();
      await capture(transport, 'large');
      // Compare inside the strip so scrolling the workspace cannot mask a reflow.
      const positions = () =>
        transport.locator('.strip').evaluate((strip) => {
          const origin = strip.getBoundingClientRect();
          return Array.from(
            strip.querySelectorAll(
              '.controls button, .clocks, .range b, label, select',
            ),
            (item) => {
              const { x, y, width, height } = item.getBoundingClientRect();
              return [x - origin.x, y - origin.y, width, height];
            },
          );
        });
      const paused = await positions();
      await page.keyboard.press('Control+k');
      const dialog = page.locator('dialog[open]');
      await dialog.locator('input').first().fill('Playback Diagnostics');
      await dialog.locator('[data-action="diagnostics"]').click();
      const close = diagnostics.getByRole('button');
      await expect(close).toBeInViewport({ ratio: 1 });
      if (fr) {
        await expect(diagnostics).toHaveAccessibleName(
          text.t('playback:diagnostics'),
        );
        await expect(diagnostics).toContainText(
          text.t('playback:cursor', { seconds: '0.000' }),
        );
        await expect(diagnostics).toContainText(
          text.t('playback:transport', { state: text.t('playback:paused') }),
        );
        await expect(close).toHaveAccessibleName(text.t('playback:close'));
      }
      const decoder = diagnostics.getByRole('combobox');
      await decoder.selectOption({ index: 0 });
      await expect(diagnostics.locator('#decoder-fallback')).toBeVisible();
      await capture(diagnostics, 'diagnostics');
      const end = diagnostics.locator('p').last();
      await end.scrollIntoViewIfNeeded();
      await expect(end).toBeInViewport({ ratio: 1 });
      await capture(diagnostics, 'end');
      await decoder.selectOption({ index: 1 });
      await expect(diagnostics.locator('#decoder-fallback')).toHaveCount(0);
      await close.focus();
      await page.keyboard.press('Enter');
      await expect(diagnostics).toHaveCount(0);
      await pause.click();
      const loop = transport
        .locator('.controls')
        .first()
        .locator('button')
        .nth(3);
      await loop.click();
      await expect(loop).toHaveAttribute('aria-pressed', 'true');
      if (fr)
        await expect(loop).toHaveAccessibleName(text.t('playback:clearLoop'));
      await loop.click();
      await expect(loop).toHaveAttribute('aria-pressed', 'false');
      const stop = transport
        .locator('.controls')
        .first()
        .locator('button')
        .nth(2);
      await stop.click();
      await expect(stop).toBeDisabled();
      await transport.locator('.cue-operationbar button').first().click();
      const footer = page.locator('main > footer');
      if (fr)
        await expect(footer).toContainText(text.t('operations:createCueDone'));
      await expect(page.locator('[data-cue-id="1"]').first()).toBeVisible();
      await capture(footer, 'created');
      await page.locator('[data-cue-id="1"]').first().dblclick();
      await expect(transport.locator('.range b').last()).toHaveText(
        '00:00:02,000',
      );
      await capture(transport, 'range');
      // A fixed-width value can paint over its neighbor without overflowing the strip.
      for (const field of await transport.locator('.range b').all())
        await fits(field);
      expect(await positions()).toEqual(paused);
      // In the full workspace a shorter editor can move the entire strip
      // while leaving all relative positions inside the strip unchanged.
      await pause.click();
      const meters = page.locator('.editor .metric-slot');
      const move = async (seconds: number) => {
        await page.locator('#test').evaluate((host, detail) => {
          host.dispatchEvent(new CustomEvent('playback-position', { detail }));
        }, seconds);
        await expect(transport.locator('output')).toHaveText(
          '00:00:0' + seconds + ',000',
        );
      };
      await move(1);
      await page.locator('.cue-followbar button').click();
      await pause.scrollIntoViewIfNeeded();
      await pause.focus();
      await expect(meters.locator('span')).toBeVisible();
      const playBox = await pause.boundingBox();
      await move(3);
      await expect(meters).toHaveAttribute('aria-hidden', 'true');
      await expect(meters).toBeEmpty();
      await expect(pause).toBeFocused();
      expect(await pause.boundingBox()).toEqual(playBox);
      await page
        .locator('.editor')
        .screenshot({ path: info.outputPath('gap.png') });
      for (const empty of ['empty', 'unavailable']) {
        await page.goto(
          url + '&empty' + (empty === 'unavailable' ? '&unavailable' : ''),
        );
        await expect(page.locator('.toolbar nav button').first()).toBeEnabled();
        await large();
        if (fr)
          await expect(video).toContainText(
            empty === 'empty'
              ? text.t('playback:mediaAction')
              : text.t('playback:noVideo'),
          );
        await capture(video, empty);
      }
      await page.goto(
        '/tests/frontend/timeline-overview/?preview&partial&language=' + query,
      );
      const overview = page.getByRole('slider').first();
      if (fr)
        await expect(overview).toHaveAttribute(
          'aria-valuetext',
          text.t('playback:partialPosition', { seconds: '36.00' }),
        );
      await capture(overview, 'partial');
    });
  }
}
