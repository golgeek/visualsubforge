import { expect, test } from '@playwright/test';
import type { MediaStatus } from '../../src/lib/client';
import { layoutLocales, localeText } from './locale-cases';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'playback');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`playback warnings ${language} at ${width}x${height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/tests/frontend/fast-editing/?preview=' + query);
      const message = page.locator('main > footer .message');
      const host = page.locator('#test');
      const ready = text.t('workspace:ready');
      await expect(message).toHaveText(ready);
      await page.addStyleTag({
        content: 'main > footer, .diagnostics {font-size:16px!important}',
      });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const warn = (
        videoColorWarning: MediaStatus['videoColorWarning'],
        subtitlePreviewError: string | null = null,
        error: string | null = null,
      ) =>
        host.evaluate(
          (el, detail) => {
            el.dispatchEvent(new CustomEvent('playback-warning', { detail }));
          },
          { videoColorWarning, subtitlePreviewError, error },
        );
      const wave = page.locator('.wavecanvas canvas').first();
      await wave.focus();
      // Enlarging the footer resizes the workspace before ResizeObserver
      // updates the pane heights. Measure only after that setup change.
      await page.waitForFunction(() => {
        const main = document.querySelector('main');
        const workspace = document.querySelector<HTMLElement>('.workspace');
        const strip = document.querySelector('.transport .strip');
        if (!main || !workspace || !strip) return false;
        return (
          main.style.getPropertyValue('--workspace-height') ===
            `${workspace.clientHeight}px` &&
          parseFloat(workspace.style.getPropertyValue('--transport-height')) >=
            strip.getBoundingClientRect().height
        );
      });
      const bounds = () =>
        page
          .locator(
            'main > footer, .wavecanvas canvas, .transport .controls button',
          )
          .evaluateAll((elements) =>
            elements.map((el) => el.getBoundingClientRect().toJSON()),
          );
      const before = await bounds();
      const stable = async () => {
        expect(await bounds()).toEqual(before);
        await expect(wave).toBeFocused();
        expect(
          await message.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
      };
      const diagnostics = t('diagnostics');
      const software = t('useSoftware', {
        decoder: t('software'),
        diagnostics,
      });
      await warn('useSoftware');
      await expect(message).toHaveText(t('colorSummary', { diagnostics }), {
        useInnerText: true,
      });
      await expect(message.locator('.color-warning')).toHaveAttribute(
        'title',
        software,
      );
      await stable();
      const detail = 'Subtitle preview: Épisode — 音声';
      await warn('useSoftware', detail);
      await expect(message).toHaveText(t('previewFailed'));
      await expect(message).toHaveAttribute('title', detail);
      await stable();
      // A late player error takes priority over preview and color warnings.
      const native = 'libmpv • Épisode 東京 • ' + 'path/'.repeat(40);
      await warn('useSoftware', detail, native);
      await expect(message).toHaveText(t('playerFailed'));
      await expect(message).toHaveAttribute('title', native);
      await stable();
      await warn(null);
      await expect(message).toHaveText(ready);
      await expect(message).not.toHaveAttribute('title', native);
      await stable();
      await wave.press('Control+k');
      const dialog = page.locator('dialog[open]');
      await dialog.locator('input').first().fill('Playback Diagnostics');
      await dialog.locator('[data-action="diagnostics"]').click();
      const panel = page.locator('.diagnostics');
      await expect(panel).toContainText(t('buildUnavailable'));
      for (const kind of ['useSoftware', 'updateDriver', 'useSdr'] as const) {
        await warn(kind);
        const remedy = panel.getByText(
          kind === 'useSoftware' ? software : t(kind),
          { exact: true },
        );
        await remedy.scrollIntoViewIfNeeded();
        await expect(remedy).toBeInViewport({ ratio: 1 });
        expect(
          await panel.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
      }
      await warn(null);
      await expect(panel).not.toContainText(t('useSdr'));
      await panel.getByRole('button').click();
      await expect(panel).toHaveCount(0);
    });
  }
}
