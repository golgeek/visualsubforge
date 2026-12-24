import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'translation');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`changed documents ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const enlarge = async (selectors: string) => {
        await page.addStyleTag({
          content: selectors + '{font-size:16px!important}',
        });
      };
      const fonts = async () =>
        page.evaluate(async () => {
          await document.fonts.ready;
        });
      for (const large of [false, true]) {
        const file = (name: string) =>
          info.outputPath((large ? 'large-' : '') + name + '.png');
        await page.goto(
          '/tests/frontend/version-comparison/?draftSafety&reviewLayout=base&removalLanguage=' +
            query,
        );
        await page.locator('button.comparison').click();
        const changes = page.getByRole('region', {
          name: text.t('changes:title'),
          exact: true,
        });
        await expect(changes.locator('.overview')).toBeVisible();
        if (!large) {
          const state = await page.evaluate(async () => {
            const fixture = './stale-draft.ts';
            const { staleDraft } = await import(fixture);
            return staleDraft();
          });
          expect(state).toEqual({
            dirty: true,
            text: 'Édition en cours',
            selected: 1,
            original: true,
            errors: [
              text.t('waveform:changed'),
              text.t('changes:changed'),
              text.t('translation:targetChanged'),
              text.t('extraction:changed'),
              text.t('issues:fixesChanged'),
            ],
          });
        }
        if (large)
          await enlarge('main > footer,main > footer span,button.comparison');
        await fonts();
        await changes
          .getByText(text.t('changes:options'), { exact: true })
          .click();
        await host.evaluate((el) =>
          el.setAttribute('data-stale-review', 'true'),
        );
        const input = changes.getByLabel(text.t('changes:tolerance'));
        await input.fill('10');
        const bar = page.locator('main > footer');
        const status = bar.locator('.message');
        await expectStableLayout(host, 'button.comparison', async () => {
          await input.press('Tab');
          await expect(status).toHaveText(text.t('changes:changed'));
        });
        await expect(status).toHaveAttribute(
          'title',
          text.t('changes:changed'),
        );
        await bar.scrollIntoViewIfNeeded();
        expect(
          await status.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
        await bar.screenshot({ path: file('review') });
        await page.goto(
          '/tests/frontend/projects/?referenceTrial=translation&language=' +
            query,
        );
        const panel = page.getByRole('region', { name: t('title') });
        const button = (name: string) =>
          panel.getByRole('button', { name, exact: true });
        if (large)
          await enlarge(
            '.translation,.translation :is(button,input,select,label,span,strong,.summary,p,pre,h3,h4)',
          );
        await button(t('attach')).click();
        await expect(panel.locator('.summary [role=status]')).toHaveText(
          t('matchingCount', { count: 2 }),
        );
        await button(t('options')).click();
        const offset = panel.getByRole('textbox', { name: t('offsetField') });
        await offset.fill('+25');
        await page.evaluate(() => {
          document.body.dataset.staleOffset = 'true';
        });
        await fonts();
        await expectStableLayout(panel, 'header button', async () => {
          await offset.press('Enter');
          await expect(panel.getByRole('alert')).toContainText(
            t('reopenTarget'),
          );
        });
        const retry = button(t('retry'));
        await retry.scrollIntoViewIfNeeded();
        await expect(retry).toBeEnabled();
        expect(
          await panel.evaluate((el) =>
            Math.max(
              ...[el, ...el.querySelectorAll('[role=alert],button')].map(
                (n) => n.scrollWidth - n.clientWidth,
              ),
            ),
          ),
        ).toBeLessThanOrEqual(1);
        await panel.screenshot({ path: file('reference') });
        await retry.click();
        await expect(panel.getByRole('alert')).toHaveCount(0);
        await expect(
          panel.getByText(t('offset', { value: '-1500' })),
        ).toBeVisible();
        await page.goto('/tests/frontend/extraction/?preview=' + query);
        await expect(
          page.locator('header.toolbar nav button').first(),
        ).toBeEnabled();
        if (large)
          await enlarge(
            'dialog[open],dialog[open] :is(button,label,small,p,span)',
          );
        await host.evaluate((el) =>
          el.setAttribute('data-missing-document', 'true'),
        );
        await host.dispatchEvent('fixture-extract');
        const dialog = page.locator('dialog[open]');
        const submit = dialog.locator('footer button').last();
        await expect(dialog.getByRole('radio').first()).toBeChecked();
        await fonts();
        await submit.focus();
        // The chooser closes for unsaved-work protection and reopens to show progress.
        const position = await submit.boundingBox();
        await submit.press('Enter');
        await expect(host).toHaveAttribute('data-stage', 'accept');
        await expect(submit).toBeDisabled();
        expect.soft(await submit.boundingBox()).toEqual(position);
        await expectStableLayout(dialog, 'footer button', async () => {
          await host.dispatchEvent('fixture-release');
          await expect(dialog.getByRole('alert')).toHaveText(
            text.t('extraction:missingDocument'),
          );
          await expect(submit).toBeEnabled();
        });
        await dialog.getByRole('alert').scrollIntoViewIfNeeded();
        await expect(submit).toBeInViewport({ ratio: 1 });
        expect(
          await dialog.evaluate((el) =>
            Math.max(
              ...[
                el,
                ...el.querySelectorAll('.tracks,[role=alert],button'),
              ].map((n) => n.scrollWidth - n.clientWidth),
            ),
          ),
        ).toBeLessThanOrEqual(1);
        await dialog.screenshot({ path: file('extraction') });
        await host.evaluate((el) =>
          el.removeAttribute('data-missing-document'),
        );
        await submit.click();
        await expect(dialog).toHaveCount(0);
        await expect(page.locator('main > footer .result')).toContainText(
          'MP4',
        );
      }
    });
  }
}
