import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const ui = localeText(language);
  const t = ui.getFixedT(null, 'textTools');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`text tool errors ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const dialog = page.locator('dialog[aria-labelledby=text-title][open]');
      const alert = dialog.getByRole('alert');
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const open = async (mode: string) => {
        await page.goto(
          '/tests/frontend/text-editing/?language=' + query + '&tools=' + mode,
        );
        await expect(dialog).toBeVisible();
      };
      const capture = async (key: string, message: string) => {
        await expect(alert).toHaveText(message);
        for (const large of [false, true]) {
          if (large)
            await page.addStyleTag({
              content:
                'dialog :is(button,label,p,summary,select,input,h3,span,pre,strong) {font-size:16px!important}',
            });
          await alert.scrollIntoViewIfNeeded();
          await expect(alert).toBeInViewport({ ratio: 0.99 });
          await expect(dialog.locator('.actions')).toBeInViewport({ ratio: 1 });
          expect(
            await alert.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
          await dialog.screenshot({
            path: info.outputPath(key + (large ? '-large' : '') + '.png'),
          });
        }
      };
      await open('draft');
      await host.evaluate((el) => el.setAttribute('data-reject-draft', ''));
      await button(t('applyDraft')).click();
      await capture('draft', t('draftFailed'));
      await expect(button(t('search'))).toBeDisabled();
      await button(t('cancel')).click();
      await expect(
        page.getByLabel(ui.t('editor:text'), { exact: true }),
      ).toHaveValue('Keep this draft');
      await open('paging&find=paging');
      await dialog.getByLabel(ui.t('find:field')).fill('été');
      await button(t('search')).click();
      await host.evaluate((el) => el.setAttribute('data-reject-page', ''));
      const next = button(t('nextMatches'));
      await next.scrollIntoViewIfNeeded();
      await expectStableLayout(
        dialog,
        '.actions button, .results nav button',
        async () => {
          await next.click();
          await expect(alert).toHaveText(ui.t('find:pageUnavailable'));
        },
      );
      await capture('page', ui.t('find:pageUnavailable'));
      await expect(alert).toHaveAttribute('title', 'Missing page');
      await host.evaluate((el) => el.removeAttribute('data-reject-page'));
      await next.click();
      await expect(button(t('goMatch', { match: 101, cue: 1 }))).toBeEnabled();
      await expect(alert).toHaveCount(0);
      await open('replace');
      await dialog.getByLabel(ui.t('find:field')).fill('été');
      await host.evaluate((el) => {
        el.setAttribute('data-preparing', '');
        el.setAttribute('data-reject-cancel', '');
      });
      await button(t('search')).click();
      await button(t('cancelPreview')).click();
      await capture('cancel', t('cancelFailed'));
      await expect(alert).toHaveAttribute('title', 'Cancel interrupted');
      await open('replace&acceptFailure=before');
      await dialog.getByRole('combobox').selectOption('replace');
      await dialog.getByLabel(ui.t('find:field')).fill('été');
      await dialog.getByLabel(t('replacement')).fill('summer');
      await button(t('preview')).click();
      await button(t('acceptAll')).click();
      await expect(host).toHaveAttribute('data-mutations', '1');
      await host.dispatchEvent('release-accept');
      await expect(button(t('close'))).toBeEnabled();
      await capture('accept', t('acceptFailed'));
      await expect(button(t('acceptAll'))).toBeDisabled();
      await expect(host).toHaveAttribute('data-mutations', '1');
    });
    test(`localized text tools ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const open = async (mode: string) => {
        await page.goto(
          '/tests/frontend/text-editing/?language=' + query + '&tools=' + mode,
        );
      };
      const host = page.locator('#test');
      const dialog = page.locator('dialog[aria-labelledby=text-title][open]');
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const status = dialog.getByRole('status');
      const actions = dialog.locator('.actions');
      const proposal = dialog.getByRole('region', { name: t('proposal') });
      const large = () =>
        page.addStyleTag({
          content:
            'dialog :is(button,label,p,summary,select,input,h3,span,pre,strong) {font-size:16px!important}',
        });
      const capture = async (name: string, focus?: Locator) => {
        await expect(dialog).toBeVisible();
        if (focus) await focus.scrollIntoViewIfNeeded();
        await expect(actions).toBeInViewport({ ratio: 1 });
        expect(
          await dialog.evaluate((d) =>
            [
              d,
              ...d.querySelectorAll(
                '.content,.actions,.inputs,.results,pre,nav,button,.match',
              ),
            ]
              .filter((el) => el.scrollWidth > el.clientWidth + 1)
              .map((el) => el.textContent?.slice(0, 75)),
          ),
        ).toEqual([]);
        await dialog.screenshot({ path: info.outputPath(name + '.png') });
      };
      const setReplace = async () => {
        await expect(dialog).toHaveAccessibleName(t('title'));
        await dialog.getByRole('combobox').selectOption('replace');
        await dialog.getByLabel(ui.t('find:field')).fill('été');
        await dialog.getByLabel(t('replacement')).fill('summer');
      };
      await open('replace&acceptFailure=after');
      await setReplace();
      const preview = button(t('preview'));
      const accept = button(t('acceptAll'));
      await expect(accept).toBeDisabled();
      await capture('inputs');
      const alert = dialog.getByRole('alert');
      await host.evaluate((el) => el.setAttribute('data-text-failure', ''));
      await preview.click();
      await expect(alert).toHaveText(t('previewFailed'));
      await expect(alert).toHaveAttribute('title', 'Worker unavailable');
      await expect(accept).toBeDisabled();
      await expect(alert).toHaveAccessibleName(t('previewFailed'));
      await capture('failed', alert);
      const enlarged = await large();
      await capture('failed-large', alert);
      await enlarged.evaluate((el) => (el as Element).remove());
      await host.evaluate((el) => el.removeAttribute('data-text-failure'));
      await host.evaluate((el) => el.setAttribute('data-preparing', ''));
      await preview.scrollIntoViewIfNeeded();
      const fixed =
        '.actions button,.inputs button,.inputs input,.inputs select,[role=status]';
      await expectStableLayout(dialog, fixed, async () => {
        await preview.click();
        await expect(status).toHaveText(t('preparing'));
        await expect(button(t('cancelPreview'))).toBeEnabled();
        await host.evaluate((el) => el.removeAttribute('data-preparing'));
        await expect(status).toHaveText(
          t('summary', {
            matches: ui.t('find:matches', { count: 3 }),
            changed: t('changed', { count: 2 }),
            rows: t('rows', { count: 2 }),
          }),
        );
        await expect(accept).toBeEnabled();
      });
      await capture('counts', status);
      const profile = dialog
        .locator('p')
        .filter({ hasText: ui.t('profiles:defaultName') });
      await expect(profile).toBeVisible();
      await capture('profile', profile);
      const row = proposal.locator('.row').first();
      await expect(row.locator('pre')).toHaveText([
        '{\\an8}<i>ÉTÉ 😀 été</i>',
        '{\\an8}<i>summer 😀 summer</i>',
      ]);
      await capture('review', row.locator('.comparison'));
      await capture('matches', button(t('goMatch', { match: 2, cue: 1 })));
      const enlargedReview = await large();
      await capture('profile-large', profile);
      await capture('large', row.locator('.match').first());
      await capture('inputs-large', dialog.locator('select'));
      await dialog.locator('summary').click();
      await capture('rules', dialog.locator('details p').first());
      await host.evaluate((el) => el.setAttribute('data-offline', 'true'));
      await expectStableLayout(dialog, '.actions button', async () => {
        await accept.click();
        await expect(status).toHaveText(t('applying'));
        await expect(host).toHaveAttribute('data-mutations', '1');
        await host.dispatchEvent('release-accept');
        await expect(alert).toHaveText(ui.t('find:refresh'));
        await expect(alert).toHaveAttribute('title', /Status offline/);
        await expect(button(t('close'))).toBeDisabled();
        await expect(accept).toBeDisabled();
      });
      const refresh = button(t('refresh'));
      await expect(status).toHaveText(t('uncertain'));
      await capture('recovery', refresh);
      await capture('refresh-error-large', alert);
      await enlargedReview.evaluate((el) => (el as Element).remove());
      await capture('refresh-error', alert);
      await host.evaluate((el) => el.removeAttribute('data-offline'));
      await refresh.click();
      await button(t('close')).click();
      await expect(host).toHaveAttribute('data-mutations', '1');
      await expect(
        page.getByLabel(ui.t('editor:text'), { exact: true }),
      ).toHaveValue(/summer/);
      await open('skips');
      await setReplace();
      await preview.click();
      const skipped = row.locator('.skip');
      await expect(skipped).toHaveText([
        t('skipped', { reason: t('skip_webVtt') }),
        t('skip_protectedRange'),
        ui.t('findings:markup_complexOverrides'),
      ]);
      await expect(row.locator('pre')).toHaveText('{\\an8}<i>ÉTÉ 😀 été</i>');
      await expect(accept).toBeEnabled();
      const replaceButtons = row.getByRole('button', { name: t('replaceOne') });
      await expect(replaceButtons).toHaveCount(2);
      for (const blocked of await replaceButtons.all())
        await expect(blocked).toBeDisabled();
      await expect(button(t('goMatch', { match: 1, cue: 1 }))).toBeEnabled();
      for (const size of ['', '-large']) {
        if (size) await large();
        for (const [index, reason] of [
          'payload',
          'protected',
          'markup',
        ].entries()) {
          const warning = skipped.nth(index);
          await capture(reason + size, warning);
          await expect(warning).toBeInViewport({ ratio: 0.99 });
        }
      }
      await open('paging&find=paging');
      await dialog.getByLabel(ui.t('find:field')).fill('été');
      await button(t('search')).click();
      const withinCue = dialog.getByRole('navigation', {
        name: t('matchPages'),
      });
      const results = dialog.getByRole('navigation', {
        name: t('resultPages'),
      });
      await expect(withinCue).toContainText(
        t('range', { first: 1, last: 100, total: 101 }),
      );
      await capture('match-pages', withinCue);
      await button(t('nextMatches')).click();
      await expect(withinCue).toContainText(
        t('range', { first: 101, last: 101, total: 101 }),
      );
      await expect(button(t('goMatch', { match: 101, cue: 1 }))).toBeEnabled();
      await large();
      await capture('result-pages-large', results);
      await expectStableLayout(dialog, '.actions button', async () => {
        await button(t('nextCues')).click();
        await expect(results).toContainText(
          t('range', { first: 101, last: 102, total: 102 }),
        );
        await expect(button(t('previousCues'))).toBeEnabled();
      });
      await capture('last-page', results);
      await open('draft');
      const draft = dialog.getByRole('region', { name: t('draftTitle') });
      await expect(draft).toBeVisible();
      await capture('draft', draft);
      await large();
      await capture('draft-large', button(t('discardDraft')));
      await button(t('cancel')).click();
      await expect(
        page.getByLabel(ui.t('editor:text'), { exact: true }),
      ).toHaveValue('Keep this draft');
      await open('spelling');
      await page
        .getByRole('button', { name: ui.t('findings:suggest'), exact: true })
        .first()
        .click();
      await expect(dialog).toHaveAccessibleName(t('languageTitle'));
      await button(t('suggest')).click();
      const word = button(t('previewWord', { word: 'hello' }));
      await expect(status).toHaveText(t('suggestionCount', { count: 1 }));
      await capture('suggestions', word);
      await word.click();
      await expect(proposal.locator('pre').last()).toHaveText(
        '😀 <i>hello helo</i>',
      );
      await large();
      await capture('spelling-large', proposal.locator('.comparison'));
      await button(t('accept')).click();
      await expect(dialog).toHaveCount(0);
      await expect(
        page.getByLabel(ui.t('editor:text'), { exact: true }),
      ).toHaveValue('😀 <i>hello helo</i>');
      await expect(
        page.getByText(t('accepted'), { exact: true }).first(),
      ).toBeVisible();
    });
  }
}
