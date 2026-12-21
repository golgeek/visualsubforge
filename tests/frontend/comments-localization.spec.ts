import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const t = localeText(language).getFixedT(null, 'comments');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized comments ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const button = (where: Locator, name: string) =>
        where.getByRole('button', { name, exact: true });
      for (const large of [false, true]) {
        const openPanel = async (threads = false) => {
          await page.goto(
            `/tests/frontend/version-comparison/?draftSafety&reviewDrafts&${threads ? 'threads&' : ''}removalLanguage=` +
              query,
          );
          if (large)
            await page.addStyleTag({
              content:
                '[data-comment-pane]{--font-size-xs:16px;--font-size-sm:16px;--font-size-md:16px} [data-comment-pane] section, [data-comment-pane] form button{font-size:16px!important}',
            });
          await page.locator('button.comparison').click();
        };
        await openPanel();
        const panel = page.locator('section[data-comment-pane]');
        const card = panel.getByRole('article').nth(1);
        await button(card, t('comment')).click();
        const form = card.getByRole('form');
        const name = form.getByLabel(t('name'));
        const field = form.getByLabel(t('commentField'), { exact: true });
        const post = button(form, t('post'));
        await expect(name).toBeFocused();
        await page.evaluate(() => document.fonts.ready);
        const thread = card.getByRole('region', {
          name: t('thread'),
          exact: true,
        });
        const capture = async (label: string, root: Locator = form) => {
          expect(
            await root.evaluate((el) =>
              [el, ...el.querySelectorAll('button,strong,span')]
                .filter((n) => n.scrollWidth > n.clientWidth + 1)
                .map((n) => n.textContent),
            ),
          ).toEqual([]);
          if (root === form) await expect(root).toBeInViewport({ ratio: 0.99 });
          if (root === thread) {
            await root.evaluate((el) => el.scrollIntoView({ block: 'end' }));
            await panel.screenshot({
              path: info.outputPath(label + (large ? '-large' : '') + '.png'),
            });
            return;
          }
          // The workspace can scroll at minimum size. The composer must
          // already fit inside its own pane before a screenshot can move it.
          expect(
            await root.evaluate((el) => {
              const pane = el
                .closest('[data-comment-pane]')!
                .getBoundingClientRect();
              const rect = el.getBoundingClientRect();
              return rect.top >= pane.top - 1 && rect.bottom <= pane.bottom + 1;
            }),
          ).toBe(true);
          await root.screenshot({
            path: info.outputPath(label + (large ? '-large' : '') + '.png'),
          });
        };
        await capture('start');
        await expect(name).toHaveAttribute('placeholder', t('namePlaceholder'));
        expect(
          await form
            .locator('.actions span')
            .evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
        ).toBe(true);
        await name.fill('Camille');
        await name.press('Tab');
        await expect(field).toBeFocused();
        await expectStableLayout(form, 'textarea,button', async () => {
          await field.fill('REJECT · Le soleil se couche.');
          await expect(button(form, t('discard'))).toBeVisible();
          await field.fill('');
          await expect(button(form, t('cancel'))).toBeVisible();
          await field.fill('REJECT · Le soleil se couche.');
        });
        await capture('draft');
        const host = page.locator('#test');
        await host.evaluate((el) =>
          el.setAttribute('data-reject-preference', 'true'),
        );
        await expectStableLayout(form, 'input,textarea,button', async () => {
          await post.click();
          await expect(form.getByRole('alert')).toHaveText(t('nameSaveFailed'));
          await expect(page.locator('main > footer .message')).toHaveAttribute(
            'title',
            'EIO • Élodie 東京',
          );
        });
        await expect(name).toHaveValue('Camille');
        await expect(field).toHaveValue('REJECT · Le soleil se couche.');
        await expect(thread).toHaveCount(0);
        await capture('name-error');
        await host.evaluate((el) =>
          el.removeAttribute('data-reject-preference'),
        );
        await expectStableLayout(form, 'textarea,button', async () => {
          await post.click();
          await expect(form.getByRole('alert')).toHaveText(t('unconfirmed'));
          await expect(page.locator('main > footer .message')).toHaveAttribute(
            'title',
            'Refused comment',
          );
        });
        await expect(field).toHaveValue('REJECT · Le soleil se couche.');
        await capture('error');
        const reject = (cause: object | null) =>
          host.evaluate((el, failure) => {
            if (failure) el.dataset.commentFailure = JSON.stringify(failure);
            else delete el.dataset.commentFailure;
          }, cause);
        for (const [failure, expected] of [
          [
            { kind: 'changed', detail: 'Unknown thread' },
            t('discussionChanged'),
          ],
          [{ kind: 'invalid', detail: 'Control characters' }, t('invalid')],
          [{ kind: 'tooLong', limit: 10000 }, t('tooLong', { limit: 10000 })],
          [{ kind: 'tooLong', limit: 'oops' }, t('unconfirmed')],
        ] as const) {
          await reject(failure);
          await expectStableLayout(form, 'textarea,button', async () => {
            await post.click();
            await expect(form.getByRole('alert')).toHaveText(expected);
          });
          await expect(field).toHaveValue('REJECT · Le soleil se couche.');
          await expect(thread).toHaveCount(0);
          await capture(
            failure.kind === 'tooLong' && failure.limit === 'oops'
              ? 'unknown'
              : failure.kind,
          );
        }
        await reject(null);
        await field.fill('Le soleil se couche.');
        await post.click();
        await expect(thread).toContainText('Le soleil se couche.');
        await expect(card).toContainText(t('count', { count: 1 }));
        const remove = button(thread, t('delete'));
        await remove.scrollIntoViewIfNeeded();
        for (const kind of ['exported', 'hasReplies'] as const) {
          await reject({ kind });
          const alert = card.getByRole('alert');
          await expectStableLayout(thread, 'button', async () => {
            await remove.click();
            await expect(alert).toHaveText(t(kind));
          });
          await expect(thread).toContainText('Le soleil se couche.');
          await panel.screenshot({
            path: info.outputPath(kind + (large ? '-large' : '') + '.png'),
          });
          await expect
            .soft(alert)
            .toBeInViewport({ ratio: 0.99, timeout: 500 });
        }
        await reject(null);
        await button(thread, t('reply')).click();
        await expect(thread.locator('textarea')).toBeFocused();
        await capture('reply', thread.locator('form'));
        await button(thread, t('cancel')).click();
        await expect(button(thread, t('reply'))).toBeFocused();
        await button(thread, t('resolve')).click();
        await expect(thread).toContainText(t('didResolve'));
        await capture('resolved', thread);
        await button(thread, t('reopen')).click();
        await expect(thread).toContainText(t('didReopen'));
        await capture('open', thread);
        await card.locator('button.select').click();
        const projected = page.locator('.original[data-comment-pane]');
        await button(projected, t('comment')).click();
        await expect(projected.locator('textarea')).toBeFocused();
        await capture('editor', projected.locator('form'));
        await projected.locator('textarea').fill('À vérifier');
        await button(projected, t('discard')).click();
        await expect(button(projected, t('comment'))).toBeFocused();
        await openPanel(true);
        const first = panel.getByRole('article').first();
        await expect(first).toContainText(t('count', { count: 2 }));
        await button(first, t('resolve')).click();
        const confirm = first.getByRole('form', { name: t('resolveThread') });
        await expect(confirm.getByLabel(t('name'))).toBeFocused();
        await capture('confirm', confirm);
        await button(confirm, t('cancel')).click();
      }
    });
  }
}
