import { expect, test } from '@playwright/test';

// Real app and media client, modeled Tauri transport. Native pixels are tested
// with the Matroska track in subtitle_preview, not via a DOM subtitle layer.
test('teletext toggles the native slot and an accepted edit retires it', async ({
  page,
}) => {
  await page.goto('/tests/frontend/fast-editing/?preview=en');
  const create = page.getByRole('button', { name: 'Create cue', exact: true });
  await create.click();
  await page.evaluate(async () => {
    const path = '/src/lib/authoring/stl-live.svelte.ts';
    const { stlLive } = await import(path);
    const transport = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = transport.invoke;
    transport.invoke = async (
      command: string,
      args: { action?: { kind: string; preview?: { grid: boolean } } },
    ) => {
      if (command === 'media_action' && args.action?.kind === 'teletext') {
        if (document.body.dataset.refuse && args.action.preview === null) {
          delete document.body.dataset.refuse;
          throw new Error('Rejected before sending');
        }
        document.body.dataset.track = JSON.stringify(args.action.preview);
        document.body.dataset.switches = String(
          Number(document.body.dataset.switches ?? 0) + 1,
        );
      }
      const result = await invoke(command, args);
      if (
        command === 'media_action' &&
        args.action?.kind === 'status' &&
        result.positionSeconds === 6.25
      )
        document.body.dataset.advanced = 'true';
      return command === 'media_action'
        ? { ...result, videoStream: 0 }
        : result;
    };
    Object.assign(stlLive, {
      generation: 1,
      revision: 1,
      enabled: true,
      grid: false,
      frames: [
        {
          cueId: '1',
          rows: [
            {
              row: 22,
              column: 4,
              text: 'Été',
              color: 3,
              characters: 3,
              bytes: 9,
              cells: 7,
            },
          ],
        },
      ],
    });
  });
  const body = page.locator('body');
  const toggle = page.getByRole('button', { name: 'Teletext preview' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'true', {
    timeout: 3000,
  });
  await expect(body).toHaveAttribute('data-track', /"text":"Été"/);
  await page
    .locator('#test')
    .evaluate((el) =>
      el.dispatchEvent(new CustomEvent('playback-position', { detail: 6.25 })),
    );
  await expect(body).toHaveAttribute('data-advanced', 'true');
  await expect(body).toHaveAttribute('data-switches', '1');
  await page.getByRole('button', { name: '40 × 23 grid' }).click();
  await expect(body).toHaveAttribute('data-track', /"grid":true/);
  await body.evaluate((el) => el.setAttribute('data-refuse', '1'));
  await toggle.click();
  const retry = page.getByRole('button', { name: 'Retry restoring subtitles' });
  await expect(retry).toBeVisible();
  await expect(body).toHaveAttribute('data-track', /"grid":true/);
  await retry.click();
  await expect(retry).toHaveCount(0);
  await expect(body).toHaveAttribute('data-track', 'null');
  await toggle.click();
  await expect(body).toHaveAttribute('data-track', /"grid":true/);
  await create.click();
  await expect(body).toHaveAttribute('data-track', 'null');
  await expect(toggle).toHaveCount(0);
  await expect(body).toHaveAttribute('data-switches', '5');
});
