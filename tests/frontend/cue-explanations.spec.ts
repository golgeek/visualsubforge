import { layoutLocales, localeText } from './locale-cases';
import { expect, test } from '@playwright/test';

test('the selected cue has distinct endpoint chips and its own explanations', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?explanations');
  await page.locator('[data-cue-id="35"]').click();
  const strip = page.locator('.issue-strip');
  await expect(
    strip.getByRole('button', { name: 'Start near shot change' }),
  ).toBeVisible();
  await expect(
    strip.getByRole('button', { name: 'End near shot change' }),
  ).toBeVisible();
  const launch = strip.getByRole('button', { name: 'All explanations…' });
  await launch.click();
  const dialog = page.getByRole('dialog', { name: 'All cue issues' });
  await expect(dialog.locator('li')).toHaveCount(4);
  await expect(dialog.locator('li')).toHaveText([
    /scene_start detail for cue 35/,
    /scene_end detail for cue 35/,
    /gap detail for cue 35/,
    /line_length detail for cue 35/,
  ]);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(launch).toBeFocused();
  const overflow = strip.getByRole('button', {
    name: 'Show all 4 cue issue groups',
  });
  await overflow.click();
  await expect(dialog.locator('li')).toHaveCount(4);
  await dialog.press('Escape');
  await expect(overflow).toBeFocused();
  await expect(
    strip.getByRole('button', { name: 'Snap to shot change…' }),
  ).toBeVisible();
  await launch.click();
  await dialog.getByRole('button', { name: 'Show all issues in file' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page
      .getByRole('complementary', { name: 'Review panel' })
      .getByRole('button', { name: /^Issues/ }),
  ).toHaveAttribute('aria-pressed', 'true');
});

for (const language of layoutLocales)
  for (const delay of [0, 120]) {
    test(`typing keeps all issue strip controls stable during a ${delay} ms read in ${language}`, async ({
      page,
    }) => {
      // Keep the draft read separate from the 700 ms idle commit, even on busy CI.
      await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
      await page.goto(
        '/tests/frontend/cue-editor/?explanations&readDelay=' +
          delay +
          '&language=' +
          (language === 'pseudo' ? 'en&pseudo' : language),
      );
      await page.locator('[data-cue-id="35"]').click();
      const strip = page.locator('.issue-strip');
      const fixLabel = localeText(language).t('issues:issueFix', { count: 1 });
      const fix = strip.getByRole('button', { name: fixLabel, exact: true });
      await expect(fix).toBeEnabled();
      const editor = page.locator('.editor textarea');
      await editor.focus();
      await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'));
      await page.clock.runFor(50);
      const snapshot = await strip.evaluateHandle((el) => {
        const editorRoot = el.closest('.editor')!;
        const ancestors: Element[] = [];
        for (
          let parent = el.parentElement;
          parent;
          parent = parent.parentElement
        ) {
          if (
            parent === document.scrollingElement ||
            parent.scrollHeight > parent.clientHeight ||
            /auto|scroll|hidden|overlay/.test(
              getComputedStyle(parent).overflowY,
            )
          )
            ancestors.push(parent);
        }
        function geometry() {
          const top = el.getBoundingClientRect().top;
          return {
            top,
            relativeTop: top - editorRoot.getBoundingClientRect().top,
            page: document.scrollingElement!.scrollTop,
            ancestors: ancestors.map((parent) => [
              parent.tagName + '.' + parent.className,
              parent.scrollTop,
            ]),
          };
        }

        const sample = () =>
          JSON.stringify({
            geometry: geometry(),
            opacity: getComputedStyle(el).opacity,
            controls: [...el.querySelectorAll('button')].map((b) => [
              b.textContent,
              b.disabled,
              getComputedStyle(b).opacity,
              b.getBoundingClientRect().toJSON(),
            ]),
          });
        const baseline = sample();
        let changed = '';
        let frames = 0;
        let frame = 0;
        function observe() {
          frames++;
          const now = sample();
          if (now !== baseline && !changed) changed = now;
          frame = requestAnimationFrame(observe);
        }
        observe();
        return () => {
          cancelAnimationFrame(frame);
          return { baseline, changed, frames };
        };
      });
      await editor.press('End');
      await editor.press('x');
      await page.clock.runFor(delay);
      await editor.press('y');
      await page.clock.runFor(190);
      const draft = await editor.inputValue();
      // Avoid a focus change here: the draft and the read must still guard Fix.
      await fix.evaluate((el: HTMLButtonElement) => el.click());
      await page.clock.runFor(210);
      await expect(page.locator('#test')).toHaveAttribute(
        'data-checked-text',
        draft,
      );
      const observation = await snapshot.evaluate((stop) => stop());
      await snapshot.dispose();
      expect(observation.frames).toBeGreaterThan(2);
      expect(observation.changed || observation.baseline).toBe(
        observation.baseline,
      );
      await expect(editor).toHaveValue(draft);
    });
  }

for (const language of layoutLocales) {
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  const text = localeText(language);
  test(`pending scene coverage stays clear of the cue detail in ${language}`, async ({
    page,
  }, info) => {
    await page.goto(
      '/tests/frontend/cue-editor/?explanations&provisional&language=' + query,
    );
    await page.locator('[data-cue-id="35"]').click();
    const strip = page.locator('.issue-strip');
    const pending = strip.getByText(text.t('issues:scenePending'));
    await expect(pending).toBeVisible();
    await expect(strip.locator('.plan button')).toBeEnabled();
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    for (const [width, height] of [
      [1100, 720],
      [400, 300],
    ] as const) {
      await page.setViewportSize({ width, height });
      for (const size of ['normal', 'large']) {
        const style =
          size === 'large'
            ? await page.addStyleTag({
                content:
                  '.editor :is(button,span,strong,select,small,label,input){font-size:16px!important}',
              })
            : null;
        await strip.screenshot({
          path: info.outputPath(`pending-${width}-${size}.png`),
        });
        const bottom = await strip
          .locator('.detail')
          .evaluate((el) => el.getBoundingClientRect().top);
        for (const item of [pending, strip.locator('.explain')]) {
          const bounds = await item.evaluate((el) => ({
            edge: el.getBoundingClientRect().bottom,
            overflow: el.scrollWidth - el.clientWidth,
          }));
          expect.soft(bounds.edge).toBeLessThanOrEqual(bottom);
          expect.soft(bounds.overflow).toBeLessThanOrEqual(1);
        }
        if (style)
          await style.evaluate((el) => {
            el.parentNode?.removeChild(el);
          });
      }
    }
  });
}

test('a provisional cue fix and pending scene counts share the Quick capture', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?explanations&provisional');
  await page.locator('[data-cue-id="35"]').click();
  const strip = page.locator('.issue-strip');
  await expect(
    strip.getByRole('button', { name: 'Fix 1 issue' }),
  ).toBeEnabled();
  await expect(strip.locator('.plan')).toContainText(
    'Provisional timing · Reflow + End 100 ms later',
  );
  for (const width of [400, 1120]) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(() =>
        strip
          .locator('.chips, .plan span')
          .evaluateAll((nodes) =>
            nodes.every(
              (el) =>
                el.scrollWidth <= el.clientWidth &&
                el.scrollHeight <= el.clientHeight,
            ),
          ),
      )
      .toBe(true);
  }
  await expect(strip.getByText('Scene check pending')).toHaveAttribute(
    'title',
    /Quick results/,
  );
  await expect(page.locator('.list-controls')).toContainText(
    '3 cues pending a full scene check',
  );
  await strip.getByRole('button', { name: 'All explanations…' }).click();
  const dialog = page.getByRole('dialog', { name: 'All cue issues' });
  await expect(dialog).toContainText('Quick results · provisional');
  await dialog.getByRole('button', { name: 'Show all issues in file' }).click();
  await expect(
    page.getByRole('region', { name: 'Subtitle issues and fixes' }),
  ).toContainText('3 cues pending a full scene check');
});

test('the selected rule changes guidance and review, while Fix keeps its cue-wide scope', async ({
  page,
}) => {
  await page.goto(
    '/tests/frontend/cue-editor/?explanations&coupled&readDelay=0',
  );
  const strip = page.locator('.issue-strip');
  const detail = strip.locator('.detail');
  const plan = strip.locator('.plan');
  const duringLoad = await plan.evaluateHandle((el) => {
    const seen: string[] = [];
    const observer = new MutationObserver(() =>
      seen.push(el.textContent ?? ''),
    );
    observer.observe(el, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    return () => {
      observer.disconnect();
      return seen.join(' ');
    };
  });
  await page.locator('[data-cue-id="35"]').click();
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await expect(detail).toContainText('22.96 characters/s (at most 20)');
  await expect(detail).toContainText('Reading speed 28.18 (below 27)');
  await expect(detail).toContainText('Shorten text or add time.');
  await expect(
    strip.getByRole('button', { name: 'Review timing…' }),
  ).toBeEnabled();
  const baseline = await editor.boundingBox();
  await strip.getByRole('button', { name: 'Line too long' }).click();
  await expect(detail).toContainText(
    'At most 40 characters per line · Reflow or shorten the text.',
  );
  await expect(detail).not.toContainText('characters/s');
  await expect(
    strip.getByRole('button', { name: 'Review reflow…' }),
  ).toBeEnabled();
  await expect(plan).toContainText(
    'Reflow + End 500 ms later · 1 left to review',
  );
  const fix = plan.getByRole('button', { name: 'Fix 2 issues' });
  await expect(fix).toBeEnabled();
  expect(await duringLoad.evaluate((stop) => stop())).not.toContain(
    'Checking fixes…',
  );
  await duringLoad.dispose();
  await strip.getByRole('button', { name: 'Spelling' }).click();
  await expect(detail).toContainText(
    '“Rivenwolde” · Review spelling · Choose a suggestion',
  );
  await expect(
    strip.getByRole('button', { name: 'Show in Issues & Fixes…' }),
  ).toBeEnabled();
  await expect(plan).toContainText('Reflow + End 500 ms later');
  expect(await editor.boundingBox()).toEqual(baseline);

  const host = page.locator('#test');
  const original = await editor.inputValue();
  const end = page.getByLabel('Cue end', { exact: true });
  await host.evaluate((el) => {
    el.dataset.holdRecheck = 'true';
  });
  await fix.click();
  await expect(host).toHaveAttribute('data-rechecking', 'true');
  await expect(fix).toHaveCount(0);
  await expect(strip).not.toContainText('500 ms later');
  await expect(editor).toHaveValue(original.replace('early we', 'early\nwe'));
  await expect(end).toHaveValue('00:00:12,200');
  await host.dispatchEvent('release-recheck');
  await expect(strip.locator('[aria-pressed]')).toHaveCount(1);
  await expect(strip.locator('[aria-pressed=true]')).toHaveText('Spelling');
  await expect(plan).toHaveText('Review manually');
  expect(await editor.boundingBox()).toEqual(baseline);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(editor).toHaveValue(original);
  await expect(end).toHaveValue('00:00:11,700');
  await expect(strip.locator('[aria-pressed]')).toHaveCount(3);
  await expect(strip.locator('[aria-pressed=true]')).toHaveText('Spelling');
  await expect(fix).toBeEnabled();
});

test('the third chip follows its finding, falls back on removal and resets across cues', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?explanations&coupled');
  await page.locator('[data-cue-id="35"]').click();
  const strip = page.locator('.issue-strip');
  const active = strip.locator('[aria-pressed=true]');
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await strip.getByRole('button', { name: 'Spelling' }).click();
  await editor.fill(
    'If the train leaves early\nwe will miss the stop at Rivenwolde.',
  );
  await editor.press('Escape');
  await expect(strip.locator('[aria-pressed]')).toHaveCount(2);
  await expect(active).toHaveText('Spelling');
  await expect(
    strip.getByRole('button', { name: 'Show in Issues & Fixes…' }),
  ).toBeEnabled();
  await editor.fill(
    'If the train leaves early\nwe will miss the stop at Rivendell.',
  );
  await editor.press('Escape');
  await expect(strip.locator('[aria-pressed]')).toHaveCount(1);
  await expect(active).toHaveText('Too fast');
  await expect(
    strip.getByRole('button', { name: 'Review timing…' }),
  ).toBeEnabled();
  await page.locator('[data-cue-id="2"]').click();
  await strip.getByRole('button', { name: 'Line too long' }).click();
  await expect(active).toHaveText('Line too long');
  await page.locator('[data-cue-id="35"]').click();
  await expect(active).toHaveText('Too fast');
  await strip.getByRole('button', { name: 'Fix 1 issue' }).click();
  await expect(strip).toContainText('No issues');
  await expect(active).toHaveCount(0);
  await expect(strip.locator('.actions button')).toHaveCount(0);
});

test('an expired preview cannot advertise a change, and Retry reads a new plan', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?explanations&coupled');
  const host = page.locator('#test');
  await host.evaluate((el) => {
    el.dataset.planEpoch = '99';
  });
  await page.locator('[data-cue-id="35"]').click();
  const plan = page.locator('.issue-strip .plan');
  await expect(plan).toContainText('Cue fixes expired');
  await expect(plan).not.toContainText('500 ms later');
  await expect(plan.getByRole('button', { name: 'Fix 2 issues' })).toHaveCount(
    0,
  );
  await host.evaluate((el) => {
    delete el.dataset.planEpoch;
  });
  await plan.getByRole('button', { name: 'Retry fixes' }).click();
  await expect(plan).toContainText('Reflow + End 500 ms later');
  await expect(
    plan.getByRole('button', { name: 'Fix 2 issues' }),
  ).toBeEnabled();
});
