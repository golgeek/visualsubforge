import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized timing repair ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/scene-quality/?policy&language=' + query,
      );
      const dock = page.locator('.review-dock');
      const host = page.locator('#test');
      const apply = dock.locator('.apply');
      const policy = dock.locator('.policy-button');
      const scroll = dock.locator('.timing-review .scroll');
      const gap = dock.locator('.rules input').first();
      const spacing = dock.locator('.switch input').last();
      const capture = async (key: string, target?: Locator) => {
        if (target)
          await target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        else await scroll.evaluate((el) => (el.scrollTop = 0));
        await dock.scrollIntoViewIfNeeded();
        await dock.screenshot({ path: info.outputPath(key + '.png') });
        const dimensions = await dock.evaluate((root) => {
          const view = root.querySelector('.timing-review .scroll')!;
          return {
            height: view.clientHeight,
            overflows: [
              root,
              ...root.querySelectorAll(
                'header,nav,.timing-review,.scroll,.policy,.rules,.change,.manual,button,footer,.preview-status',
              ),
            ]
              .filter((el) => el.scrollWidth > el.clientWidth + 1)
              .map(
                (el) => el.className + ' ' + (el.scrollWidth - el.clientWidth),
              ),
          };
        });
        expect.soft(dimensions.overflows, key).toEqual([]);
        expect.soft(dimensions.height, key).toBeGreaterThanOrEqual(64);
        await expect.soft(apply).toBeInViewport({ ratio: 1 });
        if (target) {
          const visible = await target.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const view = el.closest('.scroll')!.getBoundingClientRect();
            return r.top >= view.top - 1 && r.bottom <= view.bottom + 1;
          });
          expect.soft(visible, key).toBeTruthy();
        }
      };
      await expect(apply).toBeEnabled();
      await expect(dock).toHaveAccessibleName(text.t('repair:panel'));
      await expect(apply).toHaveText(
        text.t('timing:applyChanges', { count: 2 }),
      );
      await expect(dock.locator('.scope select')).toHaveAccessibleName(
        text.t('timing:scopeLabel'),
      );
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      await capture('initial');
      await policy.click();
      await capture('policy', spacing);
      await spacing.check();
      await expect(apply).toBeEnabled();
      await dock.locator('.policy select').selectOption('nearest');
      await expect(apply).toBeEnabled();
      await capture('edges', dock.locator('.policy select'));
      await policy.click();
      const detail = dock.locator('.change .detail').first();
      await detail.click();
      await capture('times', detail);
      await page.addStyleTag({
        content:
          '.review-dock :is(button, label, small, select, p, .number, .preview-status, .policy span) {font-size: 16px !important}',
      });
      await capture('large');
      await gap.focus();
      await capture('rules-large', gap);
      await host.evaluate((el) => el.setAttribute('data-hold-reply', 'start'));
      await expectStableLayout(
        dock,
        'header button,.apply,.rules input',
        async () => {
          await gap.press('Space');
          await expect(host).toHaveAttribute('data-held-reply', 'start');
          await expect(apply).toBeDisabled();
          await expect(dock.locator('.results')).toHaveAttribute(
            'aria-busy',
            'true',
          );
          await expect(gap).toBeFocused();
          await dock.screenshot({ path: info.outputPath('updating.png') });
          await host.dispatchEvent('release-timing-reply');
          await expect(apply).toBeEnabled();
          await expect(gap).toBeFocused();
        },
      );
      await capture('protected', gap);
      await host.evaluate((el) => el.setAttribute('data-fail-start', '1'));
      await gap.check();
      await expect(dock.getByRole('alert')).toHaveText(text.t('timing:failed'));
      await expect(dock.getByRole('alert')).toHaveAttribute(
        'title',
        /Injected preview failure/,
      );
      const retry = dock.locator('.preview-status button');
      await expect(retry).toHaveAccessibleName(text.t('timing:retry'));
      await capture('error');
      await host.evaluate((el) => el.removeAttribute('data-fail-start'));
      await retry.click();
      await expect(apply).toBeEnabled();
      await dock.locator('[data-nav-key=back-to-issues]').click();
      await expect(dock.locator('[data-review-timing]')).toBeFocused();
    });
  }
}

for (const language of layoutLocales) {
  const t = localeText(language).getFixedT(null, 'timing');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`timing refusals ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const set = async (key: string, value: string) =>
        host.evaluate((el, [k, v]) => (el.dataset[k!] = v!), [key, value]);
      const capture = async (root: Locator, key: string) => {
        await root.screenshot({ path: info.outputPath(key + '.png') });
        expect
          .soft(
            await root.evaluate((el) =>
              [el, ...el.querySelectorAll('button,.preview-status,span[role]')]
                .filter(
                  (e) =>
                    e.scrollWidth - e.clientWidth > 1 ||
                    e.scrollHeight - e.clientHeight > 1,
                )
                .map((e) => [
                  e.className,
                  e.scrollWidth - e.clientWidth,
                  e.scrollHeight - e.clientHeight,
                ]),
            ),
            key,
          )
          .toEqual([]);
      };
      for (const size of ['', 'large-']) {
        await page.goto(
          '/tests/frontend/scene-quality/?policy&language=' + query,
        );
        const dock = page.locator('.review-dock');
        const bar = dock.locator('.timing-review footer');
        const retry = bar.getByRole('button', { name: t('retry') });
        const alert = bar.getByRole('alert');
        const apply = bar.locator('.apply');
        await expect(apply).toBeEnabled();
        if (size)
          await page.addStyleTag({
            content:
              '.timing-review footer,.timing-review footer *{font-size:16px!important}',
          });
        await set('applyRefusal', 'publicationRace');
        await apply.click();
        await expect(
          bar.getByRole('status').filter({ hasText: t('recheck') }),
        ).toHaveAttribute('title', 'Apply diagnostic');
        await expect(apply).toBeEnabled();
        await capture(bar, size + 'race');
        await set('applyRefusal', 'sceneChanged');
        await apply.click();
        await expect(alert).toHaveText(t('sceneChanged'));
        await expect(apply).toBeDisabled();
        await capture(bar, size + 'sceneChanged');
        for (const reason of [
          'policyChanged',
          'workerBusy',
          'reviewOpen',
          'rejected',
        ] as const) {
          await set('timingRefusal', reason);
          await retry.click();
          await expect(alert).toHaveText(
            t(reason === 'rejected' ? 'failed' : reason),
          );
          await expect(alert).toHaveAttribute('title', 'Timing diagnostic');
          await expect(apply).toBeDisabled();
          await capture(bar, size + reason);
        }
        await set('timingRefusal', '');
        await set('holdReply', 'start');
        await retry.focus();
        await expectStableLayout(bar, 'button', async () => {
          await retry.press('Enter');
          await expect(host).toHaveAttribute('data-held-reply', 'start');
          await expect(retry).toBeFocused();
          await expect(retry).toBeDisabled();
          await capture(bar, size + 'waiting');
        });
        await host.dispatchEvent('release-timing-reply');
        await expect(apply).toBeEnabled();
        await expect(alert).toHaveCount(0);
        await set('linked', '1');
        await dock.locator('.rules input').first().click();
        await expect(alert).toHaveText(t('restoreConflict'));
        await expect(alert).toHaveAttribute('title', 'Timing conflict');
        await expect(apply).toBeDisabled();
        const linked = dock.locator('.linked-changes');
        await expect(linked).toContainText('202');
        await linked.scrollIntoViewIfNeeded();
        await capture(bar, size + 'conflict');
        await capture(linked, size + 'cues');
        await page.goto(
          '/tests/frontend/batch-timing/?paged&language=' + query,
        );
        await expect(page.locator('main')).toHaveAttribute(
          'aria-busy',
          'false',
        );
        await set('timingRefusal', 'reviewOpen');
        await host.dispatchEvent('open-shift');
        const shift = page.locator('dialog.timing-review[open]');
        const msg = shift.getByRole('alert');
        if (size)
          await page.addStyleTag({
            content:
              '.timing-review p,.timing-review button{font-size:16px!important}',
          });
        await expect(msg).toHaveText(t('reviewOpen'));
        await expect(msg).toHaveAttribute('title', 'Shift diagnostic');
        const shiftRetry = shift.getByRole('button', { name: t('retry') });
        await shiftRetry.scrollIntoViewIfNeeded();
        await capture(shift, size + 'shift');
        await set('timingRefusal', '');
        await set('failShift', '1');
        await shiftRetry.click();
        await expect(shift.locator('.apply')).toBeEnabled();
        await shift.locator('.apply').click();
        await expect(msg).toHaveText(t('acceptFailed'));
        await shiftRetry.scrollIntoViewIfNeeded();
        await capture(shift, size + 'shiftApply');
        await set('linked', '1');
        await shiftRetry.click();
        await expect(msg).toHaveText(t('coupled'));
        await expect(msg).toHaveAttribute('title', 'Coupled changes');
        await expect(shift.locator('.apply')).toBeDisabled();
        await msg.scrollIntoViewIfNeeded();
        await capture(shift, size + 'linked');
      }
    });
  }
}
