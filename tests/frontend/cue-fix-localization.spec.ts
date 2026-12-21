import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'issues');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`cue fix notices ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      for (const large of [false, true]) {
        await page.goto(
          '/tests/frontend/cue-editor/?explanations&coupled&language=' + query,
        );
        const file = (name: string) =>
          info.outputPath((large ? 'large-' : '') + name + '.png');
        const host = page.locator('#test');
        const editor = page.locator('.editor');
        const plan = editor.locator('.issue-strip .plan');
        const retry = plan.getByRole('button', {
          name: t('retry'),
          exact: true,
        });
        const fix = plan.getByRole('button', {
          name: t('issueFix', { count: 2 }),
          exact: true,
        });
        const bar = page.locator('main > footer');
        if (large)
          await page.addStyleTag({
            content:
              '.issue-strip .actions :is(span,button),main > footer,main > footer span {font-size:16px!important}',
          });
        await host.evaluate((el) => el.setAttribute('data-plan-epoch', '99'));
        await host.evaluate((el) => (el.dataset.cueFailure = 'reviewOpen'));
        await page.locator('[data-cue-id="35"]').click();
        await expect(plan.locator('.fix-reason')).toHaveText(t('fixesWaiting'));
        await expect(retry).toHaveCount(0);
        await expect(fix).toHaveCount(0);
        await editor
          .locator('.issue-strip .actions')
          .screenshot({ path: file('waiting') });
        await host.evaluate((el) => delete el.dataset.cueFailure);
        await host.dispatchEvent('release-review');
        await expect(plan.locator('.fix-reason')).toHaveText(t('fixesExpired'));
        await expect(fix).toHaveCount(0);
        await expect(retry).toHaveAttribute('title', t('fixesExpired'));
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
        await retry.scrollIntoViewIfNeeded();
        const actions = editor.locator('.issue-strip .actions');
        const capture = async (name: string) => {
          await actions.screenshot({ path: file(name) });
          expect(
            await actions
              .locator('span,button')
              .evaluateAll((nodes) =>
                nodes
                  .filter(
                    (el) =>
                      el.scrollWidth > el.clientWidth + 1 ||
                      el.scrollHeight > el.clientHeight + 1,
                  )
                  .map((el) => el.textContent),
              ),
          ).toEqual([]);
        };
        await capture('expired');
        const area = editor.locator('textarea');
        const original = await area.inputValue();
        await host.evaluate((el) => el.removeAttribute('data-plan-epoch'));
        const failure = (kind = '') =>
          host.evaluate((el, k) => (el.dataset.cueFailure = k), kind);
        const reason = plan.locator('.fix-reason');
        for (const [kind, message] of [
          ['workerBusy', t('fixesBusy')],
          ['policyChanged', t('fixesPolicy')],
          ['selectionEvidenceChanged', t('fixesScene')],
          ['preview', t('fixesFailed')],
          ['future', t('fixesFailed')],
        ] as const) {
          await failure(kind);
          await retry.focus();
          await expectStableLayout(
            editor,
            'textarea,.issue-strip,.actions,.issue-strip .actions button',
            async () => {
              await retry.press('Enter');
              if (kind === 'workerBusy') {
                await expect(host).toHaveAttribute('data-retry-pending', 'yes');
                await expect(retry).toBeDisabled();
                await expect(retry).toBeFocused();
                await expect(reason).toHaveText(t('checkingFixes'));
                await capture('pending');
                await host.dispatchEvent('release-retry');
              }
              await expect(reason).toHaveText(message);
              await expect(retry).toBeEnabled();
              await expect(retry).toBeFocused();
              await expect(retry).toHaveAccessibleDescription(message);
              await expect(fix).toHaveCount(0);
            },
          );
          if (kind === 'preview')
            await expect(reason).toHaveAttribute('title', 'Worker / 東京');
          await expect(area).toHaveValue(original);
          await capture(kind);
        }
        await failure();
        await expectStableLayout(
          editor,
          'textarea,.issue-strip,.actions,.issue-strip .actions > button',
          async () => {
            await retry.click();
            await expect(fix).toBeEnabled();
          },
        );
        await capture('ready');
        await failure('race');
        await fix.click();
        await expect(bar.locator('.message')).toHaveText(t('fixesRecheck'));
        await expect(area).toHaveValue(original);
        await expect(fix).toBeEnabled();
        await bar.screenshot({ path: file('race') });
        await failure('accept');
        await fix.click();
        await expect(bar.locator('.message')).toHaveText(t('fixesAccept'));
        await expect(area).toHaveValue(original);
        await expect(bar.locator('.message')).toHaveAttribute(
          'title',
          'Unconfirmed edit / 東京',
        );
        await bar.screenshot({ path: file('accept') });
        await failure();
        if (await retry.isVisible()) await retry.click();
        await expect(fix).toBeEnabled();
        await fix.click();
        await expect(area).toHaveValue(
          original.replace('early we', 'early\nwe'),
        );
        await expect(bar.locator('.message')).toHaveText(t('fixesApplied'));
        await bar.screenshot({ path: file('applied') });
        await editor
          .getByRole('button', { name: text.t('actions:undo'), exact: true })
          .click();
        await expect(area).toHaveValue(original);
      }
    });
  }
}
