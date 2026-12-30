// Real Settings UI, generated IPC and isolated filesystem. This does not replace
// the controlled-response browser tests or native media/GPU validation.
import assert from 'node:assert/strict';
import { Key } from 'webdriverio';
import { saveAppearance } from './start-appearance.mjs';
import { settingsPathForEditor } from './settings-path.mjs';
import { mkdir, readFile, rmdir, rename } from 'node:fs/promises';
import { join } from 'node:path';

export async function qualitySettings({
  browser,
  menu,
  invoke,
  status,
  until,
  root,
  evidence,
  record,
}) {
  async function click(label) {
    await until(`enabled ${label}`, async () => {
      const button = await browser.$('button=' + label);
      return (await button.isExisting()) && (await button.isEnabled());
    });
    await (await browser.$('button=' + label)).click();
  }
  const before = await status();
  const context = (await invoke('quality_settings')).current;
  await menu('settings');
  await click('Quality profile');
  await until('loaded quality Settings', () =>
    browser
      .$('[aria-label="Quality profile"]')
      .then((item) => item.isEnabled()),
  );
  const select = await browser.$('[aria-label="Quality profile"]');
  async function chooseProfile(id) {
    // The pinned embedded driver implements option clicks as HTMLElement.click,
    // which does not select an option in WKWebView. Dispatch the control's real
    // DOM events explicitly; Rust IPC and persistence remain unmodified.
    await browser.execute((value) => {
      const control = document.querySelector('[aria-label="Quality profile"]');
      control.value = value;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    }, id);
    await until(
      'quality profile selection',
      async () => (await select.getValue()) === id,
    );
  }
  await chooseProfile('sw3-uk-en-subset');
  assert.match(
    await (await browser.$('dialog[open] .coverage')).getText(),
    /Partial coverage/,
  );
  await until(
    'instant profile acceptance',
    async () =>
      (await invoke('quality_settings')).current.epoch > context.epoch,
  );
  assert.deepEqual(await status(), before);
  const importButton = await browser.$('button=Import quality profile');
  await importButton.click(); // cancelled file selection
  await until('cancelled profile import', () => importButton.isEnabled());
  assert.equal(await select.getValue(), 'sw3-uk-en-subset');
  await importButton.click(); // malformed profile file
  const error = await browser.$('dialog[open] [role="alert"]');
  await until('invalid profile import', async () =>
    /Invalid|invalid/.test(await error.getText().catch(() => '')),
  );
  assert.equal(await select.getValue(), 'sw3-uk-en-subset');
  await click('Export quality profile');
  const path = join(root, 'exported.vsfpreset');
  const exported = await until(
    'exported complete quality profile',
    async () => {
      try {
        return JSON.parse(await readFile(path, 'utf8'));
      } catch {
        return null;
      }
    },
  );
  assert.equal(exported.id, 'sw3-uk-en-subset');
  assert.equal(exported.rules.speed.maximumCps, null);
  assert.ok(exported.limitations.length > 0);
  await chooseProfile('vsf-default');
  await importButton.click();
  await until(
    'imported profile draft',
    async () => (await select.getValue()) === exported.id,
  );
  await browser.saveScreenshot(join(evidence, 'quality-settings.png'));
  await click('Customize a copy');
  const name = await browser.$(
    '//label[contains(., "Custom profile name")]/input',
  );
  await name.setValue('Desktop quality');
  const maximum = await browser.$(
    '//label[contains(., "Maximum duration")]/input',
  );
  await maximum.setValue('6000');
  // The number field commits on change. Driver 2 sends input while typing
  // and change on focus loss, so finish the edit before checking Rust.
  await browser.keys(Key.Tab);
  await until(
    'custom quality acceptance',
    async () =>
      (await invoke('quality_settings')).current.profile.rules.duration
        .maximumMs === 6000,
  );
  await click('Timing and snapping');
  await click('Import timing preset');
  const gap = await browser.$('//label[contains(., "Between cues")]/input');
  await until(
    'timing-only import',
    async () => (await gap.getValue()) === '167',
  );
  assert.equal(await maximum.getValue(), '6000');
  await until(
    'instant imported timing acceptance',
    async () =>
      (await invoke('quality_settings')).current.timing.cueGapMs === 167,
  );
  const confirmed = (await invoke('quality_settings')).current;

  // A real atomic replacement failure, inside this test's isolated app-data
  // directory. It must not accept the draft or discard the previous policy.
  const settings = await settingsPathForEditor(root, invoke);
  await rename(settings, settings + '.backup');
  await mkdir(settings);
  await gap.setValue('168');
  await click('Close');
  await until('failed Settings write', () =>
    browser.execute(() =>
      [...document.querySelectorAll('button')].some(
        (b) => b.textContent.trim() === 'Check saved settings',
      ),
    ),
  );
  assert.deepEqual((await invoke('quality_settings')).current, confirmed);
  assert.deepEqual(await status(), before);
  await rmdir(settings);
  await rename(settings + '.backup', settings);
  await click('Check saved settings');
  await until('reconciled settings', async () =>
    browser.execute(() =>
      [...document.querySelectorAll('button')].some(
        (b) => b.textContent.trim() === 'Retry save' && !b.disabled,
      ),
    ),
  );
  await click('Retry save');
  await until(
    'explicit settings retry accepted',
    async () =>
      (await invoke('quality_settings')).current.timing.cueGapMs === 168,
  );
  await click('Undo settings change');
  await until(
    'settings Undo accepted',
    async () =>
      (await invoke('quality_settings')).current.timing.cueGapMs === 167,
  );
  await click('Close');
  await until(
    'closed applied Settings',
    async () => !(await (await browser.$('dialog[open]')).isExisting()),
  );
  const stored = JSON.parse(await readFile(settings, 'utf8'));
  assert.ok(stored.quality.id.startsWith('custom-'));
  assert.equal(stored.quality.rules.duration.maximumMs, 6000);
  assert.deepEqual(stored.quality.rules.speed, exported.rules.speed);
  assert.equal(stored.quality.timing.cueGapMs, 167);
  assert.equal(stored.timing.cueGapMs, 167);
  assert.deepEqual(
    (await invoke('quality_settings')).current.profile,
    stored.quality,
  );
  assert.deepEqual(await status(), before);

  await menu('settings');
  await until('reopened Settings', async () =>
    (await browser.$('button=Close')).isEnabled(),
  );
  const current = (await invoke('quality_settings')).current;
  // Advance the real accepted epoch while the real dialog retains its draft.
  await invoke('preferences_save', {
    baseline: stored,
    draft: stored,
    epoch: current.epoch,
  });
  await click('Timing and snapping');
  await (
    await browser.$('//label[contains(., "Between cues")]/input')
  ).setValue('169');
  await click('Close');
  await until('stale Settings rejection', async () =>
    /Workspace settings changed/.test(
      await (
        await browser.$('dialog[open] [role="alert"]')
      )
        .getText()
        .catch(() => ''),
    ),
  );
  assert.deepEqual(JSON.parse(await readFile(settings, 'utf8')), stored);
  await (
    await (
      await browser.$('dialog[open]')
    ).$('button=Close without saving draft')
  ).click();
  await record({
    step: 'real quality selection/customization/import/export, failed write, retry and stale instant save',
    profileId: stored.quality.id,
    documentUnchanged: true,
  });
  return stored.quality;
}

export async function projectRuleIsolation({
  browser,
  menu,
  invoke,
  status,
  until,
  evidence,
  record,
  subtitleProject,
  persistedQuality,
}) {
  async function editRules(id) {
    await menu('settings');
    await browser.$('button=Quality profile').click();
    await browser.$('button=Edit project rules').click();
    await until('project rule editor', () =>
      browser.$('button=Apply project rules').isExisting(),
    );
    await browser.execute((id) => {
      const select = document.querySelector(
        'select[aria-label="Quality profile"]',
      );
      select.value = id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }, id);
    await browser.$('button=Apply project rules').click();
    await until(
      'unsaved project rules',
      async () => (await status()).projectRulesDirty,
    );
  }
  const defaultsBeforeAppearance = (await invoke('quality_settings')).defaults;
  assert.deepEqual(defaultsBeforeAppearance.profile, persistedQuality);
  await editRules('vsf-default');
  await menu('quit');
  const unsavedRules = await browser.$(
    'dialog[aria-label="Unsaved project changes"]',
  );
  await until('project save prompt for rules alone', () =>
    unsavedRules.isDisplayed(),
  );
  await unsavedRules.$('button=Cancel').click();
  await until(
    'cancel retains the dirty project',
    async () =>
      !(await unsavedRules.isDisplayed()) && (await status()).projectRulesDirty,
  );
  await menu('saveProject');
  await until(
    'saved project rules',
    // Rust can acknowledge the save before the UI accepts menu commands.
    async () =>
      !(await status()).projectRulesDirty &&
      (await browser.$('main').getAttribute('aria-busy')) === 'false',
  );
  const projectBytes = await readFile(subtitleProject);
  const projectOptions = JSON.parse(projectBytes).options;
  assert.equal(projectOptions.quality.id, 'vsf-default');
  assert.notEqual(
    projectOptions.timing.cueGapMs,
    defaultsBeforeAppearance.timing.cueGapMs,
  );
  await saveAppearance({ browser, menu, invoke, until, evidence, record });
  const afterAppearance = await invoke('quality_settings');
  assert.equal(afterAppearance.projectOwned, true);
  assert.deepEqual(afterAppearance.defaults, defaultsBeforeAppearance);
  assert.deepEqual(afterAppearance.current.profile, projectOptions.quality);
  assert.deepEqual(afterAppearance.current.timing, projectOptions.timing);
  assert.ok(!(await status()).projectRulesDirty);
  // The same project stays attached when reopening its own subtitle. Discard
  // must restore its saved rules even though no subsequent attach reloads them.
  await editRules('sw3-uk-en-subset');
  const generation = (await status()).generation;
  await menu('openSubtitles');
  await until('rules-only discard prompt', () =>
    browser
      .$('dialog[open][aria-label="Unsaved project changes"]')
      .isExisting(),
  );
  const discardDialog = await browser.$(
    'dialog[open][aria-label="Unsaved project changes"]',
  );
  await discardDialog.$('button=Discard changes').click();
  await until(
    'same project after discard',
    async () => (await status()).generation > generation,
  );
  const restoredRules = await invoke('quality_settings');
  assert.ok(restoredRules.projectOwned);
  assert.deepEqual(restoredRules.current.profile, projectOptions.quality);
  assert.deepEqual(restoredRules.current.timing, projectOptions.timing);
  assert.ok(!(await status()).projectRulesDirty);
  await record({
    step: 'Appearance saved while attached to a different-limit project; default and project rules preserved',
  });
  return { projectBytes, defaultsBeforeAppearance };
}
