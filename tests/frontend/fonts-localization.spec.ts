import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'fonts');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  test(`installed-font fallback notice ${language}`, async ({ page }, info) => {
    await page.goto(
      '/tests/frontend/font-authoring/?omitted&language=' + query,
    );
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    const notices = page.locator('details');
    await notices.locator('summary').press('Enter');
    await expect(notices).toContainText(t('noticeCount', { count: 3 }));
    await expect(notices.locator('li').first()).toHaveText(
      t('playingWithoutFonts'),
    );
    await expect(notices.locator('li').nth(1)).toHaveText('<b>Fixture.ttf</b>');
    await notices.locator('li').first().scrollIntoViewIfNeeded();
    await notices.screenshot({ path: info.outputPath('fallback.png') });
  });

  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized fonts ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const dialog = page.getByRole('dialog', { name: t('title') });
      const host = page.locator('#test');
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const attachment = dialog.getByRole('combobox', {
        name: t('attachment'),
        exact: true,
      });
      const status = dialog.getByRole('status');
      for (const large of [false, true]) {
        await page.goto('/tests/frontend/font-authoring/?language=' + query);
        if (large)
          await page.addStyleTag({
            content:
              'body, dialog, dialog :is(table,button,select,.note),.shortcut-help {font-size:16px!important}',
          });
        await expect(status).toHaveText(t('reviewing'));
        await page.evaluate(() => document.fonts.ready);
        const capture = async (
          name: string,
          anchor: Locator,
          root = dialog,
          block: 'start' | 'end' = 'start',
        ) => {
          await anchor.evaluate(
            (el, block) => el.scrollIntoView({ block }),
            block,
          );
          expect(
            await root.evaluate((el) =>
              [el, ...el.querySelectorAll('button,th,td,dd,dt,p,li')]
                .filter((item) => item.scrollWidth > item.clientWidth + 1)
                .map((item) => item.tagName),
            ),
          ).toEqual([]);
          await root.screenshot({
            path: info.outputPath(name + (large ? '-large' : '') + '.png'),
          });
        };
        await expect(button(t('addFile'))).toBeDisabled();
        await capture('draft', dialog.locator('header'));
        await capture('decision', dialog.locator('.draft'));
        await button(t('discard')).click();
        await expect(dialog).toContainText(t('records', { count: 1 }));
        const refresh = button(t('refresh'));
        await refresh.focus();
        await refresh.evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await expectStableLayout(
          dialog,
          'header button,.actions button,.video-actions button',
          async () => {
            await refresh.press('Enter');
            await expect(status).toHaveText(t('pending'));
            await expect(refresh).toBeFocused();
            await expect(refresh).toBeDisabled();
            await expect(attachment).toBeDisabled();
            await host.dispatchEvent('release-inventory');
            await expect(status).toHaveText(t('reviewing'));
            await expect(dialog).toContainText(t('records', { count: 2 }));
            await expect(refresh).toBeFocused();
          },
        );
        await capture('actions', dialog.locator('.actions'));
        await capture('inventory', dialog.locator('label').last());
        await attachment.focus();
        await attachment.evaluate((el) =>
          el.scrollIntoView({ block: 'start' }),
        );
        await expectStableLayout(dialog, 'select', async () => {
          await attachment.selectOption({ index: 1 });
          await expect(attachment).toBeFocused();
          await expect(dialog.locator('dl')).toContainText('<b>Affiche');
          await expect(dialog.locator('dl b')).toHaveCount(0);
          await expect(button(t('previewRemoval'))).toBeDisabled();
        });
        await capture('graphic', dialog.locator('label').last());
        const note = dialog.getByRole('note');
        await expect(note).toHaveText(t('graphicProblem'));
        await expect(note).toHaveAttribute('title', 'Read-only graphic');
        await capture('graphic-note', note, dialog, 'end');
        await attachment.selectOption({ index: 0 });
        await button(t('embed')).click();
        const video = dialog.getByRole('combobox', { name: t('videoFont') });
        await expect(video).toContainText('../fixture.ttf');
        await video.selectOption('6');
        await expect(video).toContainText(t('fallback', { index: 6 }));
        await capture('video', dialog.locator('label').first());
        await button(t('preview')).click();
        const review = dialog.getByRole('region', { name: t('review') });
        await expect(review).toContainText(t('tooLarge'));
        await capture('limit', review.getByRole('alert'));
        await button(t('replaceFile')).click();
        await expect(review).toContainText(t('omitted'));
        await capture('proposal', review);
        await capture('warning', review.getByRole('alert'));
        await button(t('previewRemoval')).click();
        await expect(review).toContainText(t('fallbackWarning'));
        await expect(
          review.getByRole('table', { name: t('proposal') }),
        ).toContainText(t('removed'));
        await expect(button(t('accept'))).toBeEnabled();
        await capture('remove', button(t('accept')), dialog, 'end');
        await capture('note', dialog.locator('.note'));
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        const notices = host.locator('details');
        await expect(notices).toHaveAccessibleName(t('notices'));
        await notices.locator('summary').press('Enter');
        await expect(notices).toContainText(t('noticeCount', { count: 2 }));
        await expect(notices.locator('li').first()).toHaveText(
          '<b>Fixture.ttf</b>',
        );
        await expect(notices.locator('b')).toHaveCount(0);
        await capture('notices', notices.locator('summary'), notices);
        await capture('renderer', notices.locator('ul'), notices, 'end');
      }
    });

    test(`font audit ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto('/tests/frontend/font-authoring/?language=' + query);
      const dialog = page.getByRole('dialog');
      const report = dialog.getByRole('region', { name: t('auditTitle') });
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      await expect(dialog.getByRole('status')).toHaveText(t('reviewing'));
      await button(t('discard')).click();
      const audit = button(t('audit'));
      await audit.focus();
      await audit.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await expectStableLayout(dialog, '.video-actions button', async () => {
        await audit.press('Enter');
        await expect(report).toContainText(t('notScanned'));
        await expect(audit).toBeFocused();
      });
      await expect(report).toContainText(t('auditOmitted'));
      await expect(report).toContainText('U+6771 東');
      await button(t('auditVideo')).click();
      await expect(report).toContainText(t('attached'));
      await expect(report).toContainText(t('tooLarge'));
      await expect(report).not.toContainText(t('auditOmitted'));
      await expect(report).not.toContainText(t('notScanned'));
      await report.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      expect(
        await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await dialog.screenshot({ path: info.outputPath('coverage.png') });
      await button(t('auditCue', { id: '2' })).press('Enter');
      await expect(page.locator('#test')).toHaveAttribute('data-cue', '2');
    });
    test(`font failures ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const dialog = page.getByRole('dialog', { name: t('title') });
      const host = page.locator('#test');
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const add = button(t('addFile'));
      const accept = button(t('accept'));
      const problem = (kind = '') =>
        host.evaluate((el, k) => (el.dataset.problem = k), kind);
      const failures = [
        ['picker', text.t('fileDialogs:unavailable')],
        ['filename', t('filenameLimit', { bytes: '128' })],
        ['fileSize', t('fileSize', { mib: '4' })],
        ['read', t('readFailed')],
        ['invalidFont', t('invalidFont')],
        [
          'tooManyCues',
          t('tooManyCues', {
            limit: new Intl.NumberFormat(text.language).format(100000),
          }),
        ],
        ['tooManyRecords', t('recordLimit', { limit: '200' })],
        ['totalSize', t('totalSize', { mib: '8' })],
        ['readOnly', t('requiresSupport')],
        ['future', t('previewFailed')],
        ['tools', t('toolsFailed')],
        ['video', t('videoFailed')],
        ['extraction', t('extractFailed')],
      ] as const;
      for (const large of [false, true]) {
        await page.goto('/tests/frontend/font-authoring/?language=' + query);
        if (large)
          await page.addStyleTag({
            content:
              'body, dialog, dialog :is(table,button,select,.note){font-size:16px!important}',
          });
        await expect(dialog.getByRole('status')).toHaveText(t('reviewing'));
        await page.evaluate(() => document.fonts.ready);
        await button(t('discard')).click();
        const capture = async (name: string) => {
          expect(
            await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
          ).toBe(true);
          await dialog.screenshot({
            path: info.outputPath(name + (large ? '-large' : '') + '.png'),
          });
        };
        const alert = dialog.locator('.feedback').getByRole('alert');
        for (const [kind, message] of failures) {
          await problem(kind);
          const video = ['tools', 'video', 'extraction'].includes(kind);
          const trigger = video ? button(t('embed')) : add;
          const retry = async () => {
            await trigger.focus();
            await trigger.press('Enter');
            await expect(alert).toHaveText(message);
            await expect(alert).toHaveAttribute(
              'title',
              kind === 'picker'
                ? 'Font chooser unavailable'
                : 'Font / 日本語 / fixture.otf',
            );
            await expect(alert).toBeInViewport({ ratio: 1 });
            await expect(trigger).toBeInViewport({ ratio: 1 });
            if (!video) await expect(trigger).toBeFocused();
          };
          if (kind === 'picker' || video) await retry();
          else
            await expectStableLayout(
              dialog,
              '.actions button,.video-actions button',
              retry,
            );
          await expect(accept).toHaveCount(0);
          await capture(kind);
        }
        await problem();
        await add.click();
        await expect(accept).toBeEnabled();
        await expect(alert).toHaveCount(0);
        await problem('accept');
        await accept.click();
        const warning = dialog
          .getByRole('alert')
          .filter({ hasText: t('acceptFailed') });
        await expect(warning).toHaveAttribute(
          'title',
          'Font review invalidated before acceptance',
        );
        await expect(warning).toBeInViewport({ ratio: 1 });
        await expect(accept).toBeEnabled();
        await capture('accept');
        await problem('unsupported');
        await button(t('refresh')).click();
        const attachment = dialog.getByRole('combobox', {
          name: t('attachment'),
          exact: true,
        });
        await attachment.selectOption({ index: 1 });
        const note = dialog.getByRole('note');
        await expect(note).toHaveText(t('fontProblem'));
        await expect(note).toHaveAttribute(
          'title',
          'Unsupported font structure',
        );
        await expect(add).toBeDisabled();
        await expect(button(t('previewRemoval'))).toBeDisabled();
        await expect(dialog.locator('dl')).toContainText('<b>opaque.ttf</b>');
        await note.evaluate((el) => el.scrollIntoView({ block: 'end' }));
        await capture('unsupported');
      }
    });
  }
}
