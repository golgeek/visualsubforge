import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';
import { expectStableUnderPointer } from './stable-under-pointer';

for (const language of layoutLocales) {
  const text = localeText(language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized issue browser ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/quality-checking/?anchor=700&language=' + query,
      );
      const dock = page.locator('.review-dock');
      const panel = dock.locator('.problems');
      const profileName = text.t('profiles:subset', { code: 'SW4 US FR' });
      const notes = (
        ['strict', 'cuts', 'legacy', 'consecutive', 'pixels'] as const
      ).map((key) => text.t(`profiles:${key}`));
      const host = page.locator('#test');
      const list = panel.locator('.findings');
      const row = list.locator('.primary').nth(34);
      const summary = panel.locator('.result-summary');
      const rule = panel.locator('.filters select').first();
      const controls = 'header button,.filters button,.filters select';
      const filters = panel.locator('.filters-toggle');
      const showFilters = async (open: boolean) => {
        if (!(await filters.count())) return;
        if ((await filters.getAttribute('aria-expanded')) !== String(open))
          await filters.click();
        await expect(filters).toHaveAttribute('aria-expanded', String(open));
      };
      const photo = async (key: string) => {
        await dock.scrollIntoViewIfNeeded();
        await dock.screenshot({ path: info.outputPath(key + '.png') });
        const overflow = await dock.evaluate((el) =>
          [
            el,
            ...el.querySelectorAll(
              'nav,button,header,.problems,.filters,.result-summary,.findings,.finding',
            ),
          ]
            .filter((e) => e.scrollWidth - e.clientWidth > 1)
            .map((e) => e.className + ' ' + (e.scrollWidth - e.clientWidth))
            .slice(0, 4),
        );
        expect.soft(overflow, key).toEqual([]);
        expect
          .soft(await list.evaluate((el) => el.clientHeight), key)
          .toBeGreaterThanOrEqual(38);
      };
      await expect(row).toBeAttached();
      await expect(panel).toHaveAccessibleName(text.t('findings:region'));
      await showFilters(true);
      await expect(rule).toHaveAccessibleName(text.t('findings:filterRule'));
      await showFilters(false);
      await expect(summary).toContainText(
        text.t('findings:affected', { count: 70 }),
      );
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      const finding = list.locator('.finding').first();
      await expect(finding).toContainText(
        text.t('findings:maximumCps', { value: 20 }),
      );
      const note = finding.locator('.evidence p');
      await expect(note).toHaveText(text.t('findings:why_cps_high'));
      await expect(finding.locator('small')).toHaveText(
        text.t('findings:highRate', {
          metric: text.t('issues:cpsRate', { value: '41' }),
          limit: '20',
        }),
      );
      const checkText = async (suffix: string) => {
        await finding.locator('.evidence summary').click();
        await note.evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await expect(note).toBeInViewport();
        await photo('reason' + suffix);
        await finding.locator('.evidence summary').click();
      };
      await photo('first');
      await checkText('');
      await expect(summary.getByRole('button')).toHaveAttribute(
        'title',
        notes.join(' · '),
      );
      await summary.getByRole('button').click();
      const details = list.locator(':scope > details > summary');
      await expect(details).toBeFocused();
      await expect(details).toHaveText(text.t('findings:details'));
      await photo('details');
      const profile = list
        .locator('details .policy')
        .filter({ hasText: profileName });
      const limits = list.locator('details li');
      const review = async (suffix: string) => {
        await expect(profile).toContainText(profileName);
        await expect(limits).toHaveText(notes);
        for (const [name, item] of [
          ['profile', profile],
          ['limits', limits.first()],
          ['width', limits.last()],
        ] as const) {
          await item.evaluate((el) => el.scrollIntoView({ block: 'start' }));
          await expect(item).toBeInViewport();
          await photo(name + suffix);
        }
      };
      await review('');
      await details.click();
      await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await expectStableLayout(dock, controls, async () => {
        await expectStableUnderPointer(
          page,
          row,
          () => row.click(),
          async () => {
            await expect(host).toHaveAttribute('data-read-state', 'done');
            await expect(row).toBeFocused();
            await expect(list).toHaveAttribute('aria-busy', 'false');
          },
        );
      });
      await photo('focused');
      await page.addStyleTag({
        content:
          '.review-dock :is(button, label, select, p, span, summary, small, li) {font-size:16px!important}',
      });
      await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await photo('large');
      await checkText('-large');
      await host.evaluate((el) => el.removeAttribute('data-read-state'));
      await showFilters(true);
      await expectStableLayout(dock, controls, async () => {
        await rule.selectOption('gap');
        await expect(host).toHaveAttribute('data-read-state', 'done');
        await expect(list).toHaveAttribute('aria-busy', 'false');
      });
      await expect(rule).toHaveValue('gap');
      await expect(rule.locator('option:checked')).toHaveText(
        text.t('issues:gap'),
      );
      await showFilters(false);
      await expect(list.locator('.empty')).toHaveText(
        text.t('findings:partialEmpty'),
      );
      expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
      await photo('filter');
      await summary.getByRole('button').press('Enter');
      await expect(details).toBeFocused();
      const full = list.locator('details .policy').first();
      await expect(full).toHaveText(await summary.locator('span').innerText());
      await full.scrollIntoViewIfNeeded();
      await photo('counts');
      await review('-large');
      await details.press('Enter');
      await expect(list.locator(':scope > details')).not.toHaveAttribute(
        'open',
        '',
      );
      const pause = panel.getByRole('button', {
        name: text.t('findings:pause'),
        exact: true,
      });
      // At enlarged type the pane can scroll. Finish bringing Pause into
      // view before measuring the check transition, as for finding rows.
      await pause.scrollIntoViewIfNeeded();
      await expectStableLayout(dock, controls, async () => {
        await pause.click();
        await expect(panel.getByRole('status')).toHaveText(
          text.t('findings:paused'),
        );
      });
      await photo('paused');
      await panel
        .getByRole('button', { name: text.t('findings:again'), exact: true })
        .click();
      await expect(pause).toBeEnabled();
    });
  }
}
