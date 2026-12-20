import { expectStableLayout } from './stable-layout';
import { layoutLocales, localeText } from './locale-cases';
import { expect, test } from '@playwright/test';

for (const language of layoutLocales) {
  const text = localeText(language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  const fr = language === 'fr';
  for (const [width, height, layout] of [
    [1100, 720, 'normal'],
    [400, 300, 'normal'],
    [800, 800, 'minimum'],
  ] as const) {
    test(`localized waveform ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/cue-editor/?groupMenu&assAudition&metricLayout=' +
          layout +
          '&language=' +
          query,
      );
      const host = page.locator('#test');
      await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      const panel = page.locator('.wave.panel');
      const canvas = panel.locator('.wavecanvas canvas');
      const preview = panel.locator('.timing-metrics');
      const row = page.locator('[data-cue-id="2"]');
      const first = panel.locator('.boundary').first();
      const follow = panel.locator('.follow');
      await expect(follow.getByRole('checkbox')).toHaveAccessibleName(
        text.t('waveform:follow'),
      );
      await expect(follow).toHaveText(
        text.t(
          layout === 'minimum' ? 'waveform:followShort' : 'waveform:follow',
        ),
      );
      if (fr) {
        await expect(canvas).toHaveAccessibleName(text.t('waveform:canvas'));
        await expect(canvas).toHaveAttribute('title', text.t('waveform:hint'));
      }
      await panel.screenshot({ path: info.outputPath('rest.png') });
      await panel
        .getByRole('button', {
          name: fr ? text.t('waveform:zoomIn') : /Zoom in|Zoooom iin/,
        })
        .click();
      await panel.locator('.zoom > button').last().click();
      await row.dblclick();
      await expect(first).toBeAttached();
      if (fr)
        await expect(first).toHaveAccessibleName(
          text.t('waveform:start', { time: '00:00:05,000' }),
        );
      const measure = async (name: string) => {
        await panel.scrollIntoViewIfNeeded();
        await first.focus();
        await page.keyboard.down('ArrowLeft');
        await expect(preview.locator('.timing-rs')).toBeVisible();
        await expect(preview.locator('.timing-spacing')).toHaveCount(2);
        if (fr) {
          await expect
            .poll(() => preview.ariaSnapshot())
            .toContain(text.t('measurements:fast_acceptable'));
          await expect(preview.locator('.timing-announcement')).toContainText(
            text.t('measurements:overlapBefore', {
              ms: layout === 'minimum' ? 1023400 : 2510,
            }),
          );
          await expect(preview.locator('.timing-announcement')).toContainText(
            text.t('measurements:overlapAfter', {
              ms: layout === 'minimum' ? 340 : 3000,
            }),
          );
        }
        await panel.screenshot({ path: info.outputPath(name + '.png') });
        const sizes = await panel.evaluate((el) => {
          const bounds = (selector: string) =>
            el.querySelector(selector)!.getBoundingClientRect();
          const wave = bounds('.wavecanvas canvas');
          const readout = bounds('.timing-metrics');
          const reading = bounds('.timing-rs');
          const last = bounds('.timing-spacing:last-child');
          const message = bounds('.wave-message');
          return {
            left: Math.round(Math.min(readout.left, reading.left) - wave.left),
            right: Math.round(wave.right - last.right),
            height: Math.round(readout.bottom - wave.top),
            messageTop: Math.round(message.top - wave.top),
            messageBottom: Math.round(wave.bottom - message.bottom),
            size: parseFloat(
              getComputedStyle(el.querySelector('.timing-metrics')!).fontSize,
            ),
            overflow: el.scrollWidth - el.clientWidth,
          };
        });
        expect
          .soft(sizes.left, JSON.stringify(sizes))
          .toBeGreaterThanOrEqual(0);
        expect.soft(sizes.right).toBeGreaterThanOrEqual(0);
        expect.soft(sizes.height).toBeLessThanOrEqual(20);
        expect.soft(sizes.messageTop).toBeGreaterThanOrEqual(20);
        expect.soft(sizes.messageBottom).toBeGreaterThanOrEqual(34);
        expect.soft(sizes.size).toBeGreaterThanOrEqual(9);
        expect.soft(sizes.overflow).toBeLessThanOrEqual(1);
      };
      await measure('timing');
      await page.keyboard.press('Escape');
      await page.keyboard.up('ArrowLeft');
      await expect(preview).toHaveCount(0);
      await expect(row).toContainText('00:00:05,000');
      await page.addStyleTag({
        content: `.wave .panelbar :is(label,button,strong), .wave .wave-message {font-size:16px !important} .wave .wavecanvas{font-size:14px}`,
      });
      await measure('large');
      await page.keyboard.up('ArrowLeft');
      await expect(host).toHaveAttribute('data-accepted-edits', '1');
      await expect(row).toContainText('00:00:04,990');
      await host.evaluate((el) =>
        el.dispatchEvent(
          new CustomEvent('fixture-audition-action', { detail: 'undo' }),
        ),
      );
      await expect(row).toContainText('00:00:05,000');
      await page.goto(
        '/tests/frontend/timeline-overview/?preview&language=' + query,
      );
      const marks = page.locator('section .wave').nth(1);
      if (fr)
        await expect(marks.locator('.snap-description')).toContainText(
          text.t('waveform:afterTarget', {
            ms: 130,
            target: text.t('waveform:scene'),
          }),
        );
      await marks.screenshot({ path: info.outputPath('marks.png') });
      await page.goto('/tests/frontend/fast-editing/?empty&preview=' + query);
      await expect(page.locator('.toolbar nav button').first()).toBeEnabled();
      await expect(
        panel.getByRole('button', { name: text.t('playback:mediaAction') }),
      ).toBeEnabled();
      await panel.screenshot({ path: info.outputPath('empty.png') });
    });
  }
}

for (const language of layoutLocales) {
  const text = localeText(language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`waveform failures ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const panel = page.locator('.wave.panel');
      const canvas = panel.locator('.wavecanvas canvas');
      const message = panel.locator('.wave-message');
      const mode = async (value: string) =>
        host.evaluate((el, v) => (el.dataset.wave = v), value);
      for (const scenario of ['start', 'analysis', 'read'] as const) {
        await page.goto(
          '/tests/frontend/extraction/?firstCue=none&preview=' + query,
        );
        await expect(
          page.locator('header.toolbar nav button').first(),
        ).toBeEnabled();
        await mode(scenario);
        await page.evaluate(() =>
          window.dispatchEvent(new Event('open-media')),
        );
        await expect(message).toHaveText(text.t(`waveform:${scenario}Failed`));
        await expect(canvas).toHaveAttribute('title', /Été <b>東京<\/b>/);
        await expect(canvas).toHaveAttribute('title', new RegExp('\\n'));
        await page.evaluate(() => document.fonts.ready);
        for (const size of ['', 'large-']) {
          if (size)
            await page.addStyleTag({
              content:
                '.wave .panelbar :is(label,button,strong), .wave .wave-message, .diagnostics {font-size:16px !important}',
            });
          await panel.scrollIntoViewIfNeeded();
          await panel.screenshot({
            path: info.outputPath(size + scenario + '.png'),
          });
          const bounds = await canvas.boundingBox();
          const msg = await message.boundingBox();
          expect.soft(msg!.y - bounds!.y).toBeGreaterThanOrEqual(20);
          expect
            .soft(bounds!.y + bounds!.height - msg!.y - msg!.height)
            .toBeGreaterThanOrEqual(34);
          expect
            .soft(await panel.evaluate((el) => el.scrollWidth - el.clientWidth))
            .toBeLessThanOrEqual(1);
          if (scenario === 'analysis') {
            await page.evaluate(() =>
              window.dispatchEvent(new Event('show-diagnostics')),
            );
            const diagnostic = page.locator('.diagnostics');
            const detail = diagnostic.locator('p').last();
            await expect(detail).toContainText(
              text.t('waveform:analysisFailed'),
            );
            await expect(detail).toContainText('FFmpeg · Été <b>東京</b>');
            await detail.scrollIntoViewIfNeeded();
            await expect(detail).toBeInViewport({ ratio: 1 });
            expect(
              await diagnostic.evaluate(
                (el) => el.scrollWidth - el.clientWidth,
              ),
            ).toBeLessThanOrEqual(1);
            await diagnostic.screenshot({
              path: info.outputPath(size + 'detail.png'),
            });
            await diagnostic.getByRole('button').click();
          }
        }
        if (scenario === 'read') {
          await canvas.focus();
          await expectStableLayout(
            panel,
            '.panelbar button, .wavecanvas canvas',
            async () => {
              await mode('unknown');
              await expect(canvas).toHaveAttribute(
                'title',
                text.t('waveform:hint'),
              );
              await expect(message).toHaveText(text.t('waveform:readFailed'));
              await mode('running');
              await expect(message).toHaveText(text.t('waveform:analyzing'));
              await panel.screenshot({ path: info.outputPath('pending.png') });
              await mode('');
              await expect(message).toHaveCount(0);
              await expect(canvas).toBeFocused();
              await panel.screenshot({
                path: info.outputPath('recovered.png'),
              });
            },
          );
          // Keep the last peaks while zooming. Returning to the cached window
          // clears the error even when the backend still rejects new reads.
          await mode('read');
          await panel.locator('.zoom button').first().click();
          await expect(message).toHaveText(text.t('waveform:readFailed'));
          await panel.screenshot({ path: info.outputPath('zoom.png') });
          await panel.locator('.zoom button').nth(1).click();
          await expect(message).toHaveCount(0);
          await expect(canvas).toHaveAttribute(
            'title',
            text.t('waveform:hint'),
          );
        }
      }
    });
  }
}
