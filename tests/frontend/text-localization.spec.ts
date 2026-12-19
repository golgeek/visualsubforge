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
      await large();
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
        await expect(dialog.getByRole('alert')).toContainText('Status offline');
        await expect(button(t('close'))).toBeDisabled();
        await expect(accept).toBeDisabled();
      });
      const refresh = button(t('refresh'));
      await expect(status).toHaveText(t('uncertain'));
      await capture('recovery', refresh);
      await host.evaluate((el) => el.removeAttribute('data-offline'));
      await refresh.click();
      await button(t('close')).click();
      await expect(host).toHaveAttribute('data-mutations', '1');
      await expect(
        page.getByLabel(ui.t('editor:text'), { exact: true }),
      ).toHaveValue(/summer/);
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
