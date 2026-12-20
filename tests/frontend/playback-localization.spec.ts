import { expectStableLayout } from './stable-layout';
import { layoutLocales, localeText } from './locale-cases';
import { expect, test, type Locator } from '@playwright/test';

async function fits(area: Locator) {
  await expect(area).toBeVisible();
  expect(
    await area.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
}
// A native select can clip its text without reporting scroll overflow.
// Check the visible label against the space left by padding and the arrow.
async function fitsTrack(tracks: Locator) {
  expect(
    await tracks.evaluate((el: HTMLSelectElement) => {
      const style = getComputedStyle(el);
      const canvas = document.createElement('canvas').getContext('2d')!;
      canvas.font = style.fontSize + ' ' + style.fontFamily;
      return (
        el.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight) -
        canvas.measureText(el.selectedOptions[0]!.text).width
      );
    }),
  ).toBeGreaterThanOrEqual(14);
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

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'workspace');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`playback command failures ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const transport = page.locator('.transport');
      const controls = transport.locator('.controls').first().locator('button');
      const tracks = transport.getByRole('combobox');
      const slider = page.locator('.video-panel').getByRole('slider');
      const footer = page.locator('main > footer');
      const msg = footer.locator('.message');
      const palette = async (id: 'nextFrame' | 'openMedia' | 'closeMedia') => {
        await page.keyboard.press('Control+k');
        const dialog = page.locator('dialog[open]');
        await dialog
          .locator('input')
          .first()
          .fill(localeText('en').getFixedT(null, 'actions')(id));
        await dialog.locator('[data-action="' + id + '"]').click();
        await expect(dialog).toHaveCount(0);
      };
      for (const size of ['', 'large-']) {
        await page.goto(
          '/tests/frontend/fast-editing/?commandFailures&preview=' + query,
        );
        await expect(controls.first()).toHaveAccessibleName(
          text.t('playback:pause'),
        );
        await page.evaluate(() => document.fonts.ready);
        if (size)
          await page.addStyleTag({
            content:
              'main > footer,main > footer span,.transport :is(label,span:not(.sr-only),b,output,select){font-size:16px!important}',
          });
        const fail = async (
          kind: string,
          expected: string,
          action: () => Promise<unknown>,
        ) => {
          await host.evaluate((el, k) => {
            el.dataset.commands = '';
            el.dataset.rejectVideo = k;
          }, kind);
          await action();
          await expect(msg).toHaveText(expected);
          await expect(msg).toHaveAttribute(
            'title',
            kind + ' · Été <b>東京</b>',
          );
          await fits(footer);
          await footer.screenshot({
            path: info.outputPath(size + kind + '.png'),
          });
          expect
            .soft(
              await msg.evaluate((el) =>
                Math.max(
                  el.scrollWidth - el.clientWidth,
                  el.scrollHeight - el.clientHeight,
                ),
              ),
              kind,
            )
            .toBeLessThanOrEqual(1);
          await expect(host).toHaveAttribute('data-commands', kind + ' ');
        };
        await fail('pause', t('playbackChangeUnconfirmed'), () =>
          controls.first().press('Enter'),
        );
        await expect(controls.first()).toHaveAccessibleName(
          text.t('playback:pause'),
        );
        await expect(controls.first()).toBeFocused();
        await fail('startRun', t('runUnconfirmed'), () =>
          controls.nth(1).press('Enter'),
        );
        await fail('stopRun', t('stopUnconfirmed'), () =>
          controls.nth(2).press('Enter'),
        );
        await fail('seek', t('seekUnconfirmed'), () =>
          slider.press('ArrowRight'),
        );
        await fail('step', t('stepUnconfirmed'), () => palette('nextFrame'));
        await page.mouse.move(1, 1);
        await tracks.focus();
        await fail('track', t('trackUnconfirmed'), async () => {
          await tracks.scrollIntoViewIfNeeded();
          await expectStableLayout(
            transport,
            '.controls button,select,.clocks',
            async () => {
              await tracks.selectOption('2');
              await expect(tracks).toHaveAttribute('aria-disabled', 'true');
              await expect(tracks).toBeFocused();
              await page.keyboard.press('ArrowDown');
              await expect(tracks).toHaveValue('1');
              await host.dispatchEvent('release-track');
              await expect(tracks).toBeEnabled();
              await expect(tracks).toBeFocused();
            },
          );
        });
        await expect(tracks).toHaveValue('1');
        await expect(tracks).toHaveAttribute('title', 'Français');
        await expect(tracks).toBeFocused();
        await fitsTrack(tracks);
        await transport.screenshot({
          path: info.outputPath(size + 'rejected.png'),
        });
        await tracks.scrollIntoViewIfNeeded();
        await expectStableLayout(
          transport,
          '.controls button,select,.clocks',
          async () => {
            await tracks.selectOption('2');
            await expect(tracks).toHaveValue('2');
            await expect(tracks).toBeFocused();
            await expect(tracks).toHaveAttribute('title', '日本語');
            await expect(msg).not.toHaveText(t('trackUnconfirmed'));
          },
        );
        await transport.screenshot({
          path: info.outputPath(size + 'accepted.png'),
        });
        await controls.nth(3).press('Enter');
        await expect(controls.nth(3)).toHaveAttribute('aria-pressed', 'true');
        await fail('clearLoop', t('loopUnconfirmed'), () =>
          controls.nth(3).press('Enter'),
        );
        await expect(controls.nth(3)).toHaveAttribute('aria-pressed', 'true');
        await fail('close', t('closeMediaUnconfirmed'), () =>
          palette('closeMedia'),
        );
        await fail('open', t('openMediaUnconfirmed'), () =>
          palette('openMedia'),
        );
        await expect(tracks).toHaveValue('2');
        await controls.nth(2).press('Enter');
        await expect(controls.nth(2)).toBeDisabled();
      }
    });
  }
}

for (const language of layoutLocales) {
  const t = localeText(language).getFixedT(null, 'playback');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`unnamed audio track ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto('/tests/frontend/fast-editing/?unnamed&preview=' + query);
      const transport = page.locator('.transport');
      const tracks = transport.getByRole('combobox', { name: t('track') });
      const selected = tracks.locator('option:checked');
      const fallback = t('unnamedTrack', { id: 1 });
      await expect(selected).toHaveText(fallback);
      await page.evaluate(() => document.fonts.ready);
      for (const size of ['', 'large-']) {
        if (size)
          await page.addStyleTag({
            content:
              '.transport :is(label,span:not(.sr-only),b,output,select){font-size:16px!important}',
          });
        await tracks.scrollIntoViewIfNeeded();
        await tracks.focus();
        const capture = async (name: string, label: string) => {
          await expect(selected).toHaveText(label);
          await expect(tracks).toHaveAttribute('title', label);
          await expect(tracks).toBeFocused();
          await fitsTrack(tracks);
          await tracks.screenshot({
            path: info.outputPath(size + name + '.png'),
          });
        };
        await capture('fallback', fallback);
        // File metadata can resemble the old default label. It stays literal.
        await expectStableLayout(
          transport,
          '.controls button,select,.clocks',
          async () => {
            await tracks.selectOption('2');
            await expect(tracks).toHaveAttribute('title', 'Audio 2');
          },
        );
        await capture('metadata', 'Audio 2');
        await tracks.selectOption('1');
        await expect(tracks).toHaveAttribute('title', fallback);
      }
    });
  }
}
