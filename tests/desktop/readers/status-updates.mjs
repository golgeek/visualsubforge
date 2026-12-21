import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createTranslator } from '../../../src/lib/i18n/language.ts';
import { preferences } from '../../frontend/ipc-contract-samples.ts';

export async function statusUpdates({
  root,
  launch,
  menu,
  record,
  until,
  quit,
}) {
  // Local runs check only the WebView. Reader automation is opt-in and runs
  // only on disposable accounts, never on a developer's personal profile.
  const reader = process.env.VSF_READER
    ? await (await import('./speech.mjs')).startReader()
    : null;
  const missingOrRepeated = [];
  try {
    for (const language of ['en', 'fr']) {
      const dir = join(root, language);
      await mkdir(dir);
      const initial = structuredClone(preferences);
      initial.automaticUpdates = false;
      initial.appearance.uiLanguage = language;
      initial.reviewName = '';
      await writeFile(join(dir, 'settings-v1.json'), JSON.stringify(initial), {
        flag: 'wx',
      });
      const browser = await launch([], dir);
      await until('start screen', () =>
        browser.$('.start-screen').isExisting(),
      );
      assert.equal(
        await browser.execute(() => document.documentElement.lang),
        language,
      );
      const text = createTranslator(language);
      const other = createTranslator(language === 'fr' ? 'en' : 'fr');
      const observe = async (step, key, expectedCount, action) => {
        const expected = text.t(key);
        if (!reader) {
          await action();
          await record({
            step,
            language,
            expected,
            expectedCount,
            speech: 'unmeasured',
          });
          return;
        }
        const speech = await reader.capture(action, expected, other.t(key));
        const observation = { step, language, expected, expectedCount, speech };
        await record(observation);
        console.log(JSON.stringify(observation));
        if (speech.matches !== expectedCount || speech.otherLanguageMatches)
          missingOrRepeated.push(observation);
      };
      for (const palette of [true, false]) {
        const name = palette ? 'palette' : 'settings';
        const id = palette ? 'action-empty' : 'settings-feedback';
        const input = palette
          ? 'input[aria-controls="action-results"]'
          : '.settings-content section:not([hidden]) input[type=text]';
        const close = 'button[aria-describedby="' + id + '"]';
        const key = palette ? 'shortcuts:empty' : 'settings:saved';
        const expected = text.t(key);
        if (palette) {
          await browser.execute(() => {
            document.activeElement.dispatchEvent(
              new KeyboardEvent('keydown', {
                key: 'k',
                code: 'KeyK',
                ctrlKey: !navigator.platform.startsWith('Mac'),
                metaKey: navigator.platform.startsWith('Mac'),
                bubbles: true,
                cancelable: true,
              }),
            );
          });
        } else {
          await menu('settings');
          await until('settings loaded', () =>
            browser.$('.language-choice select').isEnabled(),
          );
          await browser.execute((page) => {
            [...document.querySelectorAll('dialog[open] nav button')]
              .find((button) => button.textContent.trim() === page)
              .click();
          }, text.t('settings:editing'));
        }
        await until(name + ' field', () => browser.$(input).isDisplayed());
        await browser.execute((selector) => {
          const field = document.querySelector(selector);
          field.focus();
          field.dataset.focusLost = 'false';
          field.addEventListener(
            'blur',
            () => {
              field.dataset.focusLost = 'true';
            },
            { once: true },
          );
        }, input);
        if (reader) await delay(1800);
        const typeAndWait = async (letters) => {
          for (const letter of letters) {
            await browser.execute(
              (selector, letter) => {
                const field = document.querySelector(selector);
                field.value += letter;
                field.dispatchEvent(
                  new InputEvent('input', {
                    data: letter,
                    bubbles: true,
                    inputType: 'insertText',
                  }),
                );
              },
              input,
              letter,
            );
            await delay(90);
          }
          await until(name + ' settled', () =>
            browser.execute(
              (id, expected) =>
                document.getElementById(id)?.textContent.trim() === expected,
              id,
              expected,
            ),
          );
          await delay(reader ? 4000 : 800);
          assert.equal(
            await browser.execute((selector) => {
              const field = document.querySelector(selector);
              return (
                document.hasFocus() &&
                document.activeElement === field &&
                field.dataset.focusLost === 'false'
              );
            }, input),
            true,
            'Focus moved during ' + name,
          );
        };
        await observe(name + ' with stationary focus', key, 1, () =>
          typeAndWait(palette ? 'zzzz' : 'Lee'),
        );
        // Once the first result has been announced, another keystroke that
        // leaves it unchanged must not restart the announcement.
        if (palette)
          await observe('palette still empty after more input', key, 0, () =>
            typeAndWait('z'),
          );
        await observe(name + ' Close description', key, 1, async () => {
          await browser.execute(
            (selector) => document.querySelector(selector).focus(),
            close,
          );
          assert.ok(
            await browser.execute(
              (selector) => document.activeElement.matches(selector),
              close,
            ),
          );
          if (reader) await delay(3200);
        });
        await browser.execute(
          (selector) => document.querySelector(selector).click(),
          close,
        );
        await until(
          name + ' dismissed',
          async () => !(await browser.$(close).isExisting()),
        );
      }
      await quit();
    }
    // Complete both profiles before reporting a missing or repeated phrase.
    assert.deepEqual(
      missingOrRepeated,
      [],
      'Inspect the reader observations in receipt.json',
    );
  } finally {
    await reader?.stop();
  }
}
