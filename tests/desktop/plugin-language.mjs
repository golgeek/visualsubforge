import assert from 'node:assert/strict';
import { appendFile, cp, mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { preferences } from '../frontend/ipc-contract-samples.ts';
import {
  createTranslator,
  resolveLanguage,
} from '../../src/lib/i18n/language.ts';

// Only the chooser and user input are supplied. The desktop captures these
// packages, runs the installed helper and owns the actual Undo transaction.
export async function pluginLanguage({
  root,
  launch,
  invoke,
  evidence,
  status,
  documentIs,
  menu,
  until,
  record,
  quit,
}) {
  for (const locale of ['en', 'fr', 'fr-CA']) {
    const language = resolveLanguage(locale, []);
    const t = createTranslator(language).t;
    for (const kind of ['general', 'checker', 'spanish']) {
      const original = kind === 'spanish' ? 'Vienes mañana?' : 'Été 東京   ';
      const profile = join(root, locale + '-' + kind);
      await mkdir(profile);
      const subtitle = join(profile, 'Sous-titres.srt');
      const plugin = join(profile, 'plugin');
      const example =
        kind === 'spanish' ? 'spanish-question' : 'localized-' + kind;
      await cp(join('examples/plugins', example), plugin, {
        recursive: true,
      });
      // Exercise the alternate filename through Rust capture as well as JS.
      if (locale === 'fr-CA' && kind === 'checker')
        await rename(
          join(plugin, 'locales', 'fr.json'),
          join(plugin, 'locales', 'fr_CA.json'),
        );
      await writeFile(
        subtitle,
        `1\n00:00:01,000 --> 00:00:02,000\n${original}\n\n`,
      );

      const initial = structuredClone(preferences);
      initial.automaticUpdates = false;
      initial.appearance.uiLanguage = locale;
      await writeFile(
        join(profile, 'settings-v1.json'),
        JSON.stringify(initial),
      );
      const browser = await launch(
        [
          { kind: 'subtitles', path: subtitle },
          {
            kind: 'plugin',
            path: join(plugin, 'manifest.json'),
          },
        ],
        profile,
      );
      const click = async (label) =>
        until('enabled ' + label, () =>
          browser.execute((label) => {
            const button = [
              ...document.querySelectorAll('dialog[open] button:enabled'),
            ].find((el) => el.textContent.trim() === label);
            if (!button) return false;
            button.click();
            return true;
          }, label),
        );
      await until('start', () => browser.$('.start-screen').isExisting());
      assert.equal(
        await browser.execute(() => document.documentElement.lang),
        language,
      );
      await browser.setWindowSize(1100, 720);
      await menu('openSubtitles');
      const before = await documentIs(
        'loaded',
        (d) => d.loaded && d.cues[0]?.text === original,
      );
      await menu('plugins');
      await click(t('plugins:choose'));
      const inspect = async (previous = '') => {
        await click(t('plugins:inspectPackage'));
        await until('fresh manifest fingerprint', () =>
          browser.execute((previous) => {
            const fingerprint = document.querySelector(
              '.manifest > dl dd:last-child',
            )?.textContent;
            return fingerprint?.length === 64 && fingerprint !== previous;
          }, previous),
        );
        assert.deepEqual(await invoke('automatic_choices'), []);
        return browser.$('.manifest > dl dd:last-child').getText();
      };
      const fingerprint = await inspect();
      if (kind === 'spanish') {
        assert.equal(
          await browser.$('.manifest dd:nth-of-type(2)').getText(),
          'es',
        );
        await appendFile(
          join(plugin, 'main.js'),
          '\n// revised after inspection\n',
        );
        await click(t('plugins:run'));
        await until('changed manifest script refused before execution', () =>
          browser.execute(
            (label) =>
              [...document.querySelectorAll('dialog[open] [role=alert]')].some(
                (el) => el.textContent.includes(label),
              ),
            t('plugins:packageChanged'),
          ),
        );
        assert.equal(await browser.$('dialog[open] ol').isExisting(), false);
        await inspect(fingerprint);
      }
      await click(t('plugins:run'));
      const fr = language === 'fr';
      const expectResult = async (selector, label) =>
        until('display ' + label, () =>
          browser.execute(
            (selector, label) =>
              document.querySelector(selector)?.textContent.includes(label),
            selector,
            label,
          ),
        );
      if (kind === 'general') {
        await expectResult(
          '.general .status-text',
          fr ? '1 sous-titre sélectionné' : 'Selected cues: 1',
        );
        await expectResult(
          '.general dt',
          locale === 'fr-CA'
            ? 'Durée en millisecondes'
            : fr
              ? 'Durée (ms)'
              : 'Duration (ms)',
        );
        await expectResult(
          'option[value="TrimLines"]',
          fr ? 'Supprimer les espaces en fin de ligne' : 'Trim selected lines',
        );
        await browser.execute(() => {
          const picker = document.querySelector('.action-picker select');
          picker.value = 'TrimLines';
          picker.dispatchEvent(new Event('change', { bubbles: true }));
        });
      } else if (kind === 'spanish') {
        await expectResult(
          'dialog[open] ol',
          fr
            ? 'Vérifiez le signe ¿ dans le sous-titre 1'
            : 'Check for a missing ¿ in cue 1',
        );
      } else {
        await expectResult(
          'dialog[open] ol',
          fr
            ? 'Espaces en fin de ligne dans le sous-titre 1'
            : 'Trailing whitespace in cue 1',
        );
      }
      const screenshot = 'plugin-' + locale + '-' + kind + '.png';
      await browser.execute(() =>
        document
          .querySelector('.general .values, dialog[open] ol')
          ?.scrollIntoView({ block: 'center' }),
      );
      await browser.saveScreenshot(join(evidence, screenshot));
      if (kind === 'spanish') {
        assert.deepEqual(await invoke('automatic_choices'), []);
        const toggle = 'dialog[open] .automatic label:first-child input';
        for (const enabled of [true, false]) {
          if (!enabled) await menu('plugins');
          await until('automatic option', () => browser.$(toggle).isExisting());
          const automatic = browser.$(toggle);
          assert.equal(await automatic.isSelected(), !enabled);
          await automatic.click();
          await until(
            'persist automatic ' + enabled,
            async () =>
              (await invoke('automatic_choices')).length === Number(enabled),
          );
          assert.equal(await automatic.isSelected(), enabled);
          if (enabled) {
            const [grant] = await invoke('automatic_choices');
            assert.equal(grant.name, 'Spanish opening question mark');
            assert.equal(grant.suggest, false);
            assert.equal(grant.include, false);
          }
          await click(t('plugins:close'));
          if (!(await browser.$('.review-dock .apply-all').isExisting()))
            await menu('problems');
          if (enabled) {
            await expectResult(
              '.review-dock .finding',
              'Spanish opening question mark',
            );
            await expectResult('.review-dock .finding', '¿');
          } else {
            // The native list can be empty while the automatic checks reload.
            // Wait for the completed batch alongside the empty message.
            await expectResult(
              '.review-dock .findings .breakdown ~ .empty',
              t('findings:empty'),
            );
            assert.equal(
              await browser.$('.review-dock .finding').isExisting(),
              false,
            );
          }
          assert.equal(
            await browser
              .$('.review-dock .findings [role="alert"]')
              .isExisting(),
            false,
          );
        }
        const after = await status();
        assert.deepEqual(after.cues, before.cues);
        assert.equal(after.revision, before.revision);
        assert.equal(after.dirty, before.dirty);
        await record({
          step: 'read-only Spanish checker, automatic opt-in and disable',
          language,
          locale,
          kind,
          screenshot,
        });
        await quit();
        continue;
      }
      await click(
        t(
          kind === 'general' ? 'plugins:previewAction' : 'plugins:previewFixes',
        ),
      );
      await until('reviewed change', () =>
        browser.execute(
          (label) =>
            [...document.querySelectorAll('dialog[open] button:enabled')].some(
              (el) => el.textContent.trim() === label,
            ),
          t('plugins:accept'),
        ),
      );
      assert.deepEqual((await status()).cues, before.cues);
      await click(t('plugins:accept'));
      const after = await documentIs(
        'accepted',
        (d) => d.cues[0].text === original.trimEnd(),
      );
      assert.deepEqual(after.cues, [
        { ...before.cues[0], text: original.trimEnd() },
      ]);
      await until(
        'review dismissed',
        async () => !(await browser.$('dialog[open]').isExisting()),
      );
      await browser
        .$('.editor')
        .$('button=' + t('actions:undo'))
        .click();
      const undone = await documentIs(
        'undo',
        (d) => d.cues[0].text === original,
      );
      assert.deepEqual(undone.cues, before.cues);
      await record({
        step: 'plugin translation, preview, acceptance and Undo',
        language,
        locale,
        kind,
        screenshot,
      });
      await quit();
    }
  }
}
