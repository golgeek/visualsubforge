import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Share the default suite's two processes. The first reviews and trusts the
// folder. The first explicit checker invocation happens after process restart.
export async function pluginImport(
  { browser, menu, invoke, until, record, pack },
  saved,
) {
  const shared = join(pack, 'shared.js');
  const choices = () => invoke('plugin_choices');
  const click = async (label) => {
    const button = await until(label, async () => {
      const item = await browser.$('button=' + label);
      return (await item.isExisting()) && (await item.isEnabled()) && item;
    });
    await button.click();
  };
  const text = (selector) =>
    browser.execute(
      (selector) => document.querySelector(selector)?.textContent ?? '',
      selector,
    );
  // Probe the first job in each fresh process without starting any work.
  const page = { id: 1, findingsOffset: 0, changesOffset: 0, limit: 1 };
  const first = () => invoke('plugin_view', page);
  if (!saved) {
    await mkdir(pack);
    // One general plugin and 17 independent checkers, all trusted in one review.
    await mkdir(join(pack, 'general'));
    await writeFile(
      join(pack, 'general', 'general_plugin.js'),
      'VSSPlugin={OnRangeStartDblClick(c){c.Start+=10}};',
    );
    for (let i = 1; i <= 16; ++i)
      await writeFile(
        join(pack, 'rule' + i + '.js'),
        `VSSPlugin={Name:"Rule ${i}", HasError(c){return c.Text==="Second"?"Found ${i}":""}};`,
      );
    await writeFile(
      shared,
      Buffer.from(
        'globalThis.describeCue = () => "Durée cible " + VSSCore.CpsTarget;',
        'latin1',
      ),
    );
    await writeFile(
      join(pack, 'basic.js'),
      `LoadScript("shared.js");
      globalThis.VSSPlugin = {
        Name: "Vérifier",
        HasError(cue) { return cue.Text === "Second" ? describeCue() : ""; }
      };`,
    );
  }
  await menu('plugins');
  if (!saved) {
    await click('Import VSS folder…');
    const review = await until('VSS review', () => text('dialog .review'));
    assert.match(review, /basic\.js/);
    assert.match(review, /shared\.js/);
    assert.deepEqual(await choices(), []);
    await assert.rejects(first, /Plugin job was replaced/);
    assert.match(review, /Read as Windows-1252/);
    const encoding = await browser.$('dialog .review > label input');
    assert.equal(await encoding.isSelected(), false);
    await encoding.click();
    await click('Trust and import');
    // This suite uses a profile without a CPS target. Set an explicit
    // preference for every entry, including the general script.
    for (let i = 17; i >= 0; --i) {
      await until('select checker ' + i, () =>
        browser.execute((i) => {
          const button = document.querySelectorAll(
            '.checker button[aria-pressed]',
          )[i];
          if (!button || button.matches(':disabled')) return false;
          button.click();
          return true;
        }, i),
      );
      await until('set imported preference', () =>
        browser.execute((i) => {
          const cps = document.querySelector(
            '[aria-label="Plugin CPS target"]',
          );
          if (!cps || cps.matches(':disabled')) return false;
          const entries = document.querySelectorAll(
            '.checker button[aria-pressed]',
          );
          if (entries[i]?.getAttribute('aria-pressed') !== 'true') return false;
          cps.closest('details').open = true;
          cps.value = i === 0 ? '23' : '20';
          cps.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        }, i),
      );
    }
    saved = await until('persist imported checker', async () => {
      const current = await choices();
      return (
        current[0]?.cps === '23' &&
        current.slice(1).every((item) => item.cps === '20') &&
        current
      );
    });
    assert.equal(saved.length, 18);
    assert(saved.every((item) => item.enabled));
    assert.equal(saved[0].trust.entry, 'basic.js');
    await assert.rejects(first, /Plugin job was replaced/);
    await record({
      step: 'Reviewed VSS scripts and saved preferences without starting a plugin job',
    });
  } else {
    assert.deepEqual(await choices(), saved);
    await assert.rejects(first, /Plugin job was replaced/);
    await click('Run checker');
    await until('restored VSS finding', async () => {
      const error = await text('dialog [role="alert"]');
      assert.equal(error, '');
      return (await text('[aria-label="Plugin findings"] li')).includes(
        'Durée cible 23',
      );
    });
    const view = await first();
    assert.equal(view.fingerprint, saved[0].trust.fingerprint);
    assert.deepEqual(view.findings, [
      { cueId: '2', message: 'Durée cible 23' },
    ]);
    await click('Run enabled (18)');
    await until('17 checker results', async () => {
      const error = await text('dialog [role="alert"]');
      assert.equal(error, '');
      const results = await text('[aria-label="Combined findings"]');
      return results.includes('Findings (17)') && results.includes('Found 16');
    });
    await click('2. general/general_plugin.js');
    await click('Run checker');
    await until('general plugin action', async () =>
      (await text('[aria-label="VSS action"]')).includes(
        'Adjust selection start',
      ),
    );
    await click('1. Vérifier');
    await writeFile(shared, 'globalThis.describeCue = () => "Changed";');
    await click('Run checker');
    await until('changed VSS dependency rejected', async () =>
      (await text('dialog [role="alert"]')).includes('VSS folder changed'),
    );
    await click('Forget folder');
    await until('forgot VSS pack', async () => {
      const error = await text('dialog [role="alert"]');
      assert.doesNotMatch(error, /Preferences not saved/);
      return !(await choices()).length;
    });
    await record({
      step: 'Restart restored VSS checker and target, rejected changed dependency and forgot pack',
    });
  }
  await click('Close plugins');
  await until('closed plugins', () =>
    browser.execute(
      () =>
        !document.querySelector('dialog[open]') &&
        document.querySelector('main')?.getAttribute('aria-busy') === 'false',
    ),
  );
  return saved;
}
