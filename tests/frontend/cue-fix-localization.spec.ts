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
        await page.locator('[data-cue-id="35"]').click();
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
        await expectStableLayout(
          editor,
          'textarea,.issue-strip,.actions,.issue-strip .actions > button',
          async () => {
            await retry.click();
            await expect(fix).toBeEnabled();
          },
        );
        await capture('ready');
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
