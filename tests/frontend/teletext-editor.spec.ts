import { expect, test, type Page } from '@playwright/test';
import type { StlRequest } from '../../src/lib/client';
import { conversionReview, stlPassed } from './ipc-contract-samples';

// Exercise the real workspace, video slot and conversion dialog. Only the
// native transport (paused picture, proof and player) is synthetic.
async function review(page: Page) {
  await page
    .getByLabel('Subtitle text', { exact: true })
    .press('ControlOrMeta+k');
  const search = page.getByLabel('Search actions or cues');
  await search.fill('export converted copy');
  await search.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Export Subtitles' });
  await dialog
    .getByLabel('Conversion format', { exact: true })
    .selectOption('stl25');
  await dialog.getByText('Review conversion', { exact: true }).click();
  await expect(dialog.getByLabel('Show on video')).toBeVisible();
  return dialog;
}

async function preview(page: Page) {
  await page.goto('/tests/frontend/fast-editing/?preview=en');
  await page.evaluate(
    ({ conversionReview, stlPassed }) => {
      const transport = Reflect.get(window, '__TAURI_INTERNALS__');
      const invoke = transport.invoke;
      const state = document.body.dataset;
      let id = 0;
      let request: StlRequest;
      transport.convertFileSrc = (key: string, protocol: string) => {
        state.picture = protocol + ':' + key;
        return (
          'data:image/svg+xml,' +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="navy"/></svg>',
          )
        );
      };
      transport.invoke = async (
        command: string,
        args: {
          studio: StlRequest;
          options: typeof conversionReview.options;
          action?: { kind: string; preview: unknown; text: string };
          style?: unknown;
        },
      ) => {
        if (command === 'conversion_start') {
          request = args.studio;
          state.request = JSON.stringify(request);
          conversionReview.options = args.options;
          return ++id;
        }
        if (command === 'conversion_view') return { ...conversionReview, id };
        if (command === 'conversion_cancel') {
          state.cancelled = String(id);
          return null;
        }
        if (command === 'stl_cue_layout') return [1, null];
        if (command === 'stl_proof') {
          if (state.reject) throw new Error('Rejected');
          if (state.hold) {
            state.waiting = 'true';
            await new Promise((resolve) =>
              document.addEventListener('release-proof', resolve, {
                once: true,
              }),
            );
          }
          const proof = structuredClone(stlPassed);
          const row = proof.frames[0]!.rows[0]!;
          const p = request.settings.placements[0];
          if (p) {
            row.row = p.row ?? 22;
            if (p.align === 0) {
              row.column = p.offsets[0]! + 3;
              row.cells = Math.min(row.column + 6, 40);
              row.bytes = row.cells + 1;
            }
          }
          return proof;
        }
        if (command === 'media_action' && args.action?.kind === 'teletext')
          state.track = JSON.stringify(args.action.preview);
        if (command === 'document_action' && args.action?.kind === 'create')
          args.action.text = 'Café';
        if (command === 'text_format') {
          state.style = JSON.stringify(args.style);
          return { text: '{\\1c&H00FFFF&}Café{\\1c}', start: 0, end: 0 };
        }
        const result = await invoke(command, args);
        return command === 'media_action'
          ? {
              ...result,
              videoStream: 0,
              paused: true,
              runState: 'idle',
              positionSeconds: 5,
            }
          : result;
      };
    },
    { conversionReview, stlPassed },
  );
  await page.getByRole('button', { name: 'Create cue', exact: true }).click();
  const dialog = await review(page);
  await dialog.getByLabel('Show on video').check();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-track',
    /"text":"Café"/,
  );
}

test('drag on a paused picture, reset, undo, redo and reuse the draft in Export Subtitles', async ({
  page,
}) => {
  await preview(page);
  const body = page.locator('body');
  const video = page.locator('.video-panel');
  const edit = video.getByRole('button', { name: 'Edit teletext placement' });
  const handle = video.getByRole('button', { name: 'Move teletext cue' });
  await expect(handle).toHaveCount(0);
  await expect(body).not.toHaveAttribute('data-picture', /./);
  await expect(edit).toBeEnabled();
  await edit.click();
  await expect(body).toHaveAttribute('data-picture', 'vsfframe:1-5000');
  await expect(handle).toBeVisible();
  const grid = video.getByRole('group', { name: 'Teletext grid' });
  await expect
    .poll(async () => {
      const rect = (await grid.boundingBox())!;
      return rect.width / rect.height;
    })
    .toBeCloseTo(4 / 3, 1);
  const box = (await grid.boundingBox())!;
  await video.screenshot({ path: test.info().outputPath('teletext.png') });

  await handle.hover();
  await page.mouse.down();
  await page.mouse.move(box.x - 10, box.y - 10, { steps: 5 });
  await expect(body).toHaveAttribute('data-cancelled', '1');
  await page.mouse.up();
  const moved = /"column":3,"row":1/;
  await expect(body).toHaveAttribute('data-track', moved);
  await video.getByRole('button', { name: 'Reset placement' }).click();
  await expect(body).toHaveAttribute('data-track', /"row":22/);
  await video.getByRole('button', { name: 'Undo placement' }).click();
  await expect(body).toHaveAttribute('data-track', moved);
  await video.getByRole('button', { name: 'Redo placement' }).click();
  await expect(body).toHaveAttribute('data-track', /"row":22/);
  await video.getByRole('button', { name: 'Undo placement' }).click();
  await expect(body).toHaveAttribute('data-track', moved);
  await edit.click();
  await expect(handle).toHaveCount(0);
  await expect(video.locator('.video-space')).toBeVisible();
  await review(page);
  const request = JSON.parse((await body.getAttribute('data-request'))!);
  expect(request.settings.placements).toEqual([
    { cueId: '1', row: 1, align: 0, offsets: [0] },
  ]);
});
test('placement stays local on cancelled drags, encoder rejection and late proof', async ({
  page,
}) => {
  await preview(page);
  const body = page.locator('body');
  const video = page.locator('.video-panel');
  const edit = video.getByRole('button', { name: 'Edit teletext placement' });
  await edit.click();
  const handle = video.getByRole('button', { name: 'Move teletext cue' });
  const guides = video.getByLabel('Safe areas');
  await expect(guides).toBeChecked();
  await guides.uncheck();
  await expect(video.locator('.title-safe')).toHaveCount(0);
  await handle.focus();
  await handle.hover();
  await page.mouse.down();
  await page.mouse.move(750, 30);
  await handle.press('Escape');
  await page.mouse.up();
  await expect(body).toHaveAttribute('data-cancelled', '1');
  await body.evaluate((el) => (el.dataset.reject = '1'));
  await handle.press('ArrowUp');
  await expect(video.getByRole('alert')).toBeVisible();
  await expect(body).toHaveAttribute('data-cancelled', '2');
  await expect(
    video.getByRole('button', { name: 'Undo placement' }),
  ).toBeDisabled();
  await body.evaluate((el) => {
    delete el.dataset.reject;
    el.dataset.hold = '1';
  });
  await handle.press('ArrowUp');
  await expect(body).toHaveAttribute('data-waiting', 'true');
  await edit.click();
  await expect(handle).toHaveCount(0);
  await page.evaluate(() => document.dispatchEvent(new Event('release-proof')));
  await expect(body).toHaveAttribute('data-cancelled', '3');
  await expect(body).toHaveAttribute('data-track', /"row":22/);
  await body.evaluate((el) => {
    delete el.dataset.hold;
  });
  await review(page);
  expect(
    JSON.parse((await body.getAttribute('data-request'))!).settings.placements,
  ).toEqual([]);
});

test('a line color remains a text operation with the extended SRT opt-in', async ({
  page,
}) => {
  await preview(page);
  const video = page.locator('.video-panel');
  await video.getByRole('button', { name: 'Edit teletext placement' }).click();
  await video.getByRole('button', { name: 'Line color' }).click();
  const yellow = video.getByRole('button', { name: 'Yellow' });
  await expect(yellow).toBeDisabled();
  await video.getByRole('checkbox', { name: /Use extended SRT/ }).check();
  await yellow.click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-style',
    JSON.stringify({ lineColor: { rgb: [255, 255, 0], extended: true } }),
  );
  await expect(page.getByLabel('Subtitle text', { exact: true })).toHaveValue(
    '{\\1c&H00FFFF&}Café{\\1c}',
  );
  await expect(
    video.getByRole('button', { name: 'Edit teletext placement' }),
  ).toHaveCount(0);
  await expect(page.locator('body')).toHaveAttribute('data-track', 'null');
});
