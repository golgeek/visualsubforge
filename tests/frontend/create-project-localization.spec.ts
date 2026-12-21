import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const ui = localeText(language);
  const t = ui.getFixedT(null, 'project');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized project saves ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const state = page.locator('body');
      const host = page.locator('#test');
      const dialog = (name: string) =>
        page.getByRole('dialog', { name, exact: true });
      const create = dialog(t('create'));
      const failure = dialog(t('failure'));
      const button = (root: Locator, name: string) =>
        root.getByRole('button', { name, exact: true });
      const name = create.getByLabel(t('name'), { exact: true });
      const companion = create.getByLabel(t('companion'), { exact: true });
      const primary = create.locator('button[type=submit]');
      const alert = create.getByRole('alert');
      const fixed = '.actions,.cancel,button[type=submit]';
      for (const enlarged of [false, true]) {
        const suffix = enlarged ? '-large' : '';
        const load = async (path: string) => {
          await page.goto('/tests/frontend/' + path + '&language=' + query);
          if (enlarged)
            await page.addStyleTag({
              content:
                'dialog[open],dialog[open] :is(label,p,fieldset,button,input,span){font-size:16px!important}dialog[open] h2{font-size:1.35em!important}',
            });
        };
        const capture = async (root: Locator, key: string) => {
          await page.evaluate(() => document.fonts.ready);
          for (const action of await root.locator('.actions button').all())
            await expect(action).toBeInViewport({ ratio: 1 });
          expect(
            await root.evaluate((el) =>
              [
                el,
                ...el.querySelectorAll(
                  '.fields,fieldset,section,.actions,button,p,h2',
                ),
              ]
                .filter((n) => n.scrollWidth > n.clientWidth + 1)
                .map((n) => n.textContent?.slice(0, 70)),
            ),
          ).toEqual([]);
          if (root === create) {
            const lines = await create.locator('.cancel').evaluate((el) => {
              const range = document.createRange();
              range.selectNodeContents(el);
              return range.getClientRects().length;
            });
            expect(lines).toBe(1);
          }
          await root.screenshot({
            path: info.outputPath(key + suffix + '.png'),
          });
        };
        const start = async (quick = false) => {
          await load('start-screen/?preview&createProject=ass');
          await button(page.locator('main'), ui.t('start:new')).click();
          await expect(
            page.getByLabel(ui.t('editor:text'), { exact: true }),
          ).toBeVisible();
          if (quick)
            await button(page.locator('main'), ui.t('workspace:save')).click();
          else await host.dispatchEvent('fixture-save-project');
          await expect(name).toBeFocused();
        };
        await start();
        await expect(companion).toHaveValue('Interview.fr.ass');
        await capture(create, 'initial');
        await name.fill('Taken');
        await expect(companion).toHaveValue('Taken.fr.ass');
        await companion.fill('Été.fr.ass');
        await button(create, t('choose')).click();
        await expect(
          create.getByLabel(t('folder'), { exact: true }),
        ).toHaveValue('/destination');
        await expectStableLayout(create, fixed, async () => {
          await primary.click();
          await expect(alert).toHaveText(
            t('createExists', { path: '/destination/Taken.vsfproject' }),
          );
          await expect(alert).toBeInViewport({ ratio: 0.99 });
        });
        await capture(create, 'collision');
        await name.fill('Blocked');
        await expect(companion).toHaveValue('Été.fr.ass');
        await expectStableLayout(create, fixed, async () => {
          await primary.click();
          await expect(create.getByRole('status')).toHaveText(
            t('companionSaved', { path: '/destination/Été.fr.ass' }),
          );
          await expect(alert).toHaveText(
            t('saveWrite', { detail: 'EACCES • Été <b>東京</b>' }),
          );
          await expect(alert).toBeInViewport({ ratio: 0.99 });
        });
        await capture(create, 'createdPartial');
        await name.fill('Finished');
        await button(create, t('retryProject')).click();
        await expect(create).toHaveCount(0);
        const req = JSON.parse(
          (await host.getAttribute('data-create-request'))!,
        );
        expect(req.companionName).toBeNull();
        expect(req.workspace.subtitlePath).toBe('/destination/Été.fr.ass');
        await expect(page.locator('footer')).toContainText(
          t('created', { path: '/destination/Finished.vsfproject' }),
        );
        await start(true);
        await expect(button(create, t('onlyAs'))).toBeVisible();
        await name.fill('Changed');
        await expectStableLayout(create, fixed, async () => {
          await primary.click();
          await expect(alert).toHaveText(t('changedOnCreate'));
          await expect(alert).toBeInViewport({ ratio: 0.99 });
        });
        await expect(host).not.toHaveAttribute('data-create-writes', /.+/);
        await expect(button(create, t('onlyAs'))).toHaveCount(0);
        await capture(create, 'markers');
        await button(create, t('createWithoutScenes')).click();
        await expect(create).toHaveCount(0);
        expect(
          JSON.parse((await host.getAttribute('data-create-request'))!)
            .workspace.omitMarkersFor,
        ).toEqual({ size: 10, modified: 'replacement', sampleHash: 'sample' });
        await load('start-screen/?preview&createProject=srt');
        await button(page.locator('main'), ui.t('start:open')).click();
        await page.getByLabel(ui.t('editor:text'), { exact: true }).fill('Été');
        await button(page.locator('main'), ui.t('workspace:save')).click();
        await expect(create).toContainText(t('updates'));
        await expect(create).toContainText('/captions.srt');
        await create.locator('.reference').scrollIntoViewIfNeeded();
        await capture(create, 'standalone');
        await button(create, t('only')).click();
        await expect(host).toHaveAttribute('data-subtitle-writes', '1');
        await expect(host).not.toHaveAttribute('data-create-writes', /.+/);
        await load('start-screen/?preview&createProject=srt');
        await button(page.locator('main'), ui.t('start:open')).click();
        await page
          .getByLabel(ui.t('editor:text'), { exact: true })
          .fill('Nouvelle version');
        await button(page.locator('main'), ui.t('workspace:save')).click();
        await name.fill('ChangedSubtitles');
        await expectStableLayout(create, fixed, async () => {
          await primary.click();
          await expect(alert).toHaveText(
            t('createSubtitleChanged', {
              cancel: ui.t('workspace:cancel'),
              action: ui.t('actions:saveAs'),
            }),
          );
          await expect(alert).toBeInViewport({ ratio: 0.99 });
        });
        await capture(create, 'externalEdit');
        await button(create, ui.t('workspace:cancel')).click();
        await expect(create).toHaveCount(0);
        await expect(host).not.toHaveAttribute('data-subtitle-writes', /.+/);
        await expect(
          page.getByLabel(ui.t('editor:text'), { exact: true }),
        ).toHaveValue('Nouvelle version');
        await load(
          'projects/?referenceTrial=destinations&protected&partial&rules',
        );
        await page
          .getByLabel(ui.t('workspace:saveMenu'), { exact: true })
          .selectOption('saveProjectAs');
        await button(dialog(t('subtitles')), t('saveBoth')).click();
        await expect(button(failure, t('dismiss'))).toBeFocused();
        await expect(failure).toContainText(
          t('partial', { path: '/copy.srt', project: '/copy.vsfproject' }),
        );
        await capture(failure, 'partial');
        await button(failure, t('retryProject')).click();
        await expect(page.locator('footer')).toContainText(t('bothSaved'));
        await expect(state).toHaveAttribute('data-subtitle-writes', '1');
        await expect(state).toHaveAttribute('data-project-writes', '2');
        await load('projects/?referenceTrial=failedQuit');
        await expect(button(failure, t('cancelQuit'))).toBeFocused();
        await capture(failure, 'failedQuit');
        await page.keyboard.press('Escape');
        await expect(failure).toBeHidden();
        await expect(state).not.toHaveAttribute('data-exited', 'yes');
      }
    });
  }
}
