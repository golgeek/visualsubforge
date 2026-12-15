import { chromium } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { makeClip } from './live-playback.mjs';
import { stagePack } from './live-performance.mjs';

const root = process.env.RUNNER_TEMP,
  exe = join(root, 'Preview', 'visualsubforge.exe');
const source = join(root, 'Quai.srt'),
  pack = join(root, 'Règles VSS');
await copyFile('tests/fixtures/plugins/vss-reference/dialogue.srt', source);
await mkdir('evidence');
process.env.VSF_PUBLIC_JSPLUGIN = resolve('pack', 'jsplugin');
console.log(
  'Pinned pack',
  await stagePack(pack),
  'Installed GUI',
  createHash('sha256')
    .update(await readFile(exe))
    .digest('hex'),
);
const clip = await makeClip(root);
const first = 'Léa, attends ici.',
  expected = 'Léa, ATTENDS ici.';
let child, page, browser;
let chosenFolder = pack;
const cmd = (text) =>
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', text],
    {
      timeout: 30000,
      env: { ...process.env, VSF_PROBE_PACK: chosenFolder },
      encoding: 'utf8',
    },
  );
const button = (name) =>
  page.getByRole('button', { name, exact: typeof name === 'string' });
const shot = async (label) => {
  await page.screenshot({ path: 'evidence/' + label + '.png', timeout: 4500 });
  console.log(label);
};
const text = () =>
  page.getByRole('textbox', { name: 'Subtitle text', exact: true });
async function cue(value) {
  await page.waitForFunction(
    (v) => document.querySelector('[aria-label="Subtitle text"]')?.value === v,
    value,
  );
}
async function launch(port, value = first, media = []) {
  child = spawn(exe, ['--', ...media, source], {
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        '--remote-debugging-address=127.0.0.1 --remote-debugging-port=' + port,
    },
    stdio: 'inherit',
  });
  const endpoint = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100; ++i) {
    if (child.exitCode !== null) throw Error('App exited ' + child.exitCode);
    if (
      await fetch(endpoint + '/json/version')
        .then((r) => r.ok)
        .catch(() => false)
    )
      break;
    await delay(250);
  }
  browser = await chromium.connectOverCDP(endpoint, { timeout: 10000 });
  for (let i = 0; i < 100; ++i) {
    page = browser
      .contexts()
      .flatMap((c) => c.pages())
      .find((p) => p.url().includes('tauri.localhost'));
    if (page) break;
    await delay(200);
  }
  if (!page)
    throw Error(
      'No app page. ' +
        browser
          .contexts()
          .flatMap((c) => c.pages())
          .map((p) => p.url()),
    );
  page.setDefaultTimeout(16000);
  await cue(value);
}
async function close() {
  const end = once(child, 'exit', { signal: AbortSignal.timeout(20000) });
  cmd('(Get-Process -Id ' + child.pid + ').CloseMainWindow()');
  assert.equal((await end)[0], 0);
  await browser.close();
  page = null;
}
async function plugins() {
  await page.locator('main[aria-busy="false"]').waitFor();
  await text().focus();
  await page.keyboard.press('Control+k');
  await page.locator('#palette-action-plugins').click();
  await button('Close plugins').waitFor();
}
const general = () =>
  page.locator('.checker button[title*="general_plugin.js"]');
const target = () => page.locator('[aria-label="Plugin RS target index"]');
async function selectGeneral() {
  await general().click();
  await page
    .locator('summary')
    .filter({ hasText: 'Plugin preferences and settings' })
    .click();
}
async function pickFolder(path) {
  chosenFolder = path;
  console.log(
    cmd(`
 $ErrorActionPreference='Stop'
 Add-Type -AssemblyName UIAutomationClient
 Add-Type -AssemblyName UIAutomationTypes
 $u=[Windows.Automation.AutomationElement]
 $top=[Windows.Automation.TreeScope]::Children
 $deep=[Windows.Automation.TreeScope]::Descendants
 $cond=[Windows.Automation.PropertyCondition]::new($u::ProcessIdProperty,[int]${child.pid})
 $picker=[Windows.Automation.PropertyCondition]::new($u::ClassNameProperty,'#32770')
 for($i=0;$i -lt 20;$i++) {
    $appWindows=$u::RootElement.FindAll($top,$cond)
    foreach($window in $appWindows){
       if ($i -eq 0) {Write-Host $window.Current.Name $window.Current.ClassName}
       $dialog=$window.FindFirst([Windows.Automation.TreeScope]::Subtree,$picker)
       if($dialog){break}
    }
    if($dialog){break}
    Start-Sleep -Milliseconds 250
 }
 if(!$dialog) {throw 'Expected native folder picker'}
 Write-Host $dialog.Current.Name $dialog.Current.ProcessId
 Start-Sleep -Milliseconds 500
 $all=$dialog.FindAll($deep,[Windows.Automation.Condition]::TrueCondition)
 $all | Where-Object { $_.Current.AutomationId -match '^1|^4' -or $_.Current.Name -match 'Folder|Address' } | ForEach-Object {Write-Host $_.Current.Name $_.Current.AutomationId $_.Current.ClassName}
 $edit=$dialog.FindFirst($deep,[Windows.Automation.PropertyCondition]::new($u::AutomationIdProperty,'1152'))
 Add-Type -Namespace VSF -Name Picker -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll",CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
public static extern IntPtr SendMessage(IntPtr handle, uint message, IntPtr param, string value);
'@
 if ($edit.Current.ClassName -ne 'Edit' -or !$edit.Current.NativeWindowHandle) {throw 'Expected native folder edit control'}
 $okText = [VSF.Picker]::SendMessage([IntPtr]$edit.Current.NativeWindowHandle, 0x000C, [IntPtr]::Zero, $env:VSF_PROBE_PACK)
 if ($okText -eq [IntPtr]::Zero) {throw 'Windows rejected folder text'}
 $buttons=@($all | Where-Object { $_.Current.AutomationId -eq '1' -and $_.Current.ClassName -eq 'Button' -and $_.Current.Name -eq 'Select Folder' })
 if ($buttons.Count -ne 1 -or !$buttons[0].Current.NativeWindowHandle) {throw 'Expected one Select Folder button'}
 $ok=$buttons[0]
 Write-Host $ok.Current.Name
 if ($ok.Current.ClassName -ne 'Button' -or $ok.Current.Name -ne 'Select Folder') {throw 'Expected Select Folder'}
 [void][VSF.Picker]::SendMessage([IntPtr]$ok.Current.NativeWindowHandle, 0x00F5, [IntPtr]::Zero, $null)
 `),
  );
  await button('Trust and import').waitFor();
}
try {
  await launch(9324);
  await plugins();
  await button('Import VSS folder…').click({ noWaitAfter: true });
  await pickFolder(pack);
  assert.equal(await page.locator('.review input:checked').count(), 16);
  await shot('01-trust');
  await button('Trust and import').click();
  await selectGeneral();
  await target().fill('2');
  await button('Close plugins').click();
  await close();
  await launch(9325);
  await plugins();
  await selectGeneral();
  assert.equal(await target().inputValue(), '2');
  assert.equal(await page.locator('.checker').count(), 16);
  await shot('02-restored');
  await button(/^Run enabled/).click();
  const findings = () => page.locator('[aria-label="Combined findings"]');
  await findings().waitFor({ timeout: 45000 });
  console.log('Combined', (await findings().innerText()).slice(0, 800));
  await findings()
    .getByRole('button', { name: 'Cue 1', exact: true })
    .first()
    .click();
  await cue(first);
  await plugins();
  await general().click();
  await button('Run checker').click();
  await page.locator('.general .status-text').waitFor();
  assert.equal(await page.locator('.general dd').count(), 8);
  await page.locator('[aria-label="Live feedback for this document"]').check();
  await button('Close plugins').click();
  await page.waitForFunction(() =>
    document
      .querySelector('[aria-label="Live plugin feedback"] span')
      ?.textContent.includes('CPS:'),
  );
  await text().focus();
  await text().evaluate((el) => el.setSelectionRange(5, 12, 'backward'));
  const command = async (label, prefix) => {
    await page.keyboard.press('Control+k');
    await page.locator('input[aria-controls="action-results"]').waitFor();
    await page.keyboard.type(label);
    await page.waitForFunction(
      (prefix) =>
        document.activeElement
          ?.getAttribute('aria-activedescendant')
          ?.startsWith(prefix),
      prefix,
    );
    await page.keyboard.press('Enter');
  };
  const selection = () =>
    page.waitForFunction(() => {
      const e = document.querySelector('[aria-label="Subtitle text"]');
      return (
        document.activeElement === e &&
        e.selectionStart === 5 &&
        e.selectionEnd === 12 &&
        e.selectionDirection === 'backward'
      );
    });
  const previewCase = async () => {
    await command('Toggle case', 'palette-plugin-');
    await page.getByText(expected, { exact: true }).first().waitFor();
  };
  await previewCase();
  await page.keyboard.press('Escape');
  await cue(first);
  await selection();
  await previewCase();
  await shot('03-selection');
  for (
    let i = 0;
    i < 5 &&
    !(await button('Apply all changes').evaluate(
      (e) => e === document.activeElement,
    ));
    i++
  )
    await page.keyboard.press('Tab');
  assert.ok(
    await button('Apply all changes').evaluate(
      (e) => e === document.activeElement,
    ),
  );
  await page.keyboard.press('Enter');
  await cue(expected);
  await selection();
  await command('Undo', 'palette-action-undo');
  await cue(first);
  await selection();
  console.log(
    'Keyboard preview, cancel, apply and Undo restored backward selection and focus',
  );
  await button('Redo').click();
  await cue(expected);
  const originalBytes = await readFile(source);
  const saveOnly = async () => {
    await page.locator('main[aria-busy="false"]').waitFor();
    await text().focus();
    await page.keyboard.press('Control+s');
    await button(/^Save subtitles only/).click();
  };
  const holding = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; $file=[IO.File]::Open($env:PROBE_SOURCE,'Open','Read','Read'); try { [Console]::WriteLine('LOCKED'); [Console]::ReadLine() | Out-Null } finally { $file.Dispose() }"
  ], {env: {...process.env, PROBE_SOURCE:source}, stdio:['pipe','pipe','inherit']});
  const stopped = once(holding,'exit',{signal:AbortSignal.timeout(30000)});
  try {
    assert.equal((await once(holding.stdout,'data',{signal:AbortSignal.timeout(6000)}))[0].toString().trim(),'LOCKED');
    await saveOnly();
    await page.getByText(/Cannot replace document file/).first().waitFor();
    await page.locator('.edit-status').filter({hasText:'Unsaved changes'}).waitFor();
    assert.equal(await text().inputValue(),expected);
    assert.deepEqual(await readFile(source),originalBytes);
    await shot('03a-lock-refused-original-intact-and-edit-unsaved');
  } finally {
    holding.stdin.end('release\n');
    assert.equal((await stopped)[0],0);
  }
  await saveOnly();
  await page.locator('.edit-status').filter({hasText:'Subtitles · Saved'}).waitFor({timeout:15000});
  assert.ok((await readFile(source, 'utf8')).includes(expected));
  await shot('03b-save-after-unlock');
  console.log('PASS refused locked replacement kept original bytes and pending edit, saved on retry');
  await close();
  await launch(9326, expected, [clip]);
  await page.waitForFunction(
    () =>
      document
        .querySelector('footer')
        ?.innerText.includes('Completed Standard scan') ||
      document.body.innerText.includes('Completed Standard scan'),
    null,
    { timeout: 45000 },
  );
  await page
    .locator('.video-panel canvas[role=slider][aria-disabled="false"]')
    .waitFor();
  await shot('04-reopened');
  const wave = page.locator('canvas[aria-label^="Audio waveform:"]');
  await wave.waitFor({ timeout: 45000 });
  await page
    .locator('.wave-message')
    .waitFor({ state: 'hidden', timeout: 45000 });
  await plugins();
  await button(/^Run enabled/).click();
  await findings().waitFor({ timeout: 45000 });
  console.log(
    'Combined with scene coverage',
    (await findings().innerText()).slice(0, 1300),
  );
  assert.equal(await findings().locator('option').count(), 17);
  assert.equal(await findings().locator('[role="alert"]').count(), 0);
  assert.match(await findings().innerText(), /Scene coverage · checked/);
  assert.match(await findings().innerText(), /30ms overlap/);
  await shot('04-with-media');
  await button('Close plugins').click();
  await plugins();
  await general().click();
  await button('Run checker').click();
  await page.locator('.general .status-text').waitFor();
  await page.locator('[aria-label="Live feedback for this document"]').check();
  await button('Close plugins').click();
  await button('Fit').click();
  await delay(350);
  const slider = page.locator('.video-panel canvas[role=slider]');
  const frame = await wave.boundingBox();
  await wave.dblclick({
    position: { x: (frame.width * 3.2) / 12, y: frame.height - 8 },
  });
  const original = "<i>- J'ai les deux billets.\n- Pourquoi faire ?</i>";
  await cue(original);
  await page.waitForFunction(
    () =>
      Math.abs(
        Number(
          document
            .querySelector('.video-panel canvas[role=slider]')
            .getAttribute('aria-valuenow'),
        ) - 2.7,
      ) < 0.08,
  );
  await page.waitForFunction(() =>
    document
      .querySelector('[aria-label="Live plugin feedback"] span')
      ?.textContent.includes('CPS:'),
  );
  await button(/^(Play|Resume)$/).click();
  await page.waitForFunction(
    () =>
      Number(
        document
          .querySelector('.video-panel canvas[role=slider]')
          .getAttribute('aria-valuenow'),
      ) > 3.0,
  );
  await button('Pause').click();
  const bar = await slider.boundingBox();
  await slider.click({
    position: { x: (bar.width * 3.2) / 12, y: bar.height / 2 },
  });
  await page.waitForFunction(
    () =>
      Math.abs(
        Number(
          document
            .querySelector('.video-panel canvas[role=slider]')
            .getAttribute('aria-valuenow'),
        ) - 3.2,
      ) < 0.08,
  );
  await cue(original);
  await shot('05-waveform');
  await wave.focus();
  await page.keyboard.press('Control+k');
  await page
    .locator('button[id^="palette-plugin-"]')
    .filter({ hasText: 'Split cue at paused cursor' })
    .click();
  await page.getByText('New second part', { exact: false }).first().waitFor();
  const proposed = await page
    .locator('dialog.compact[open] article .comparison > div:last-child pre')
    .allTextContents();
  assert.deepEqual(
    proposed.map((x) => x.trim()),
    ["<i>J'ai les deux billets.</i>", '<i>Pourquoi faire ?</i>'],
  );
  console.log(
    'Split preview',
    await page.locator('dialog.compact[open]').innerText(),
  );
  const rows = page.locator('dialog.compact[open] article');
  assert.equal(await rows.count(), 2);
  for (const row of await rows.all())
    assert.match(await row.innerText(), /formatting/);
  await shot('06-split');
  await button('Apply all changes').click();
  const count = async (n) =>
    page.waitForFunction(
      (n) =>
        [...document.querySelectorAll('.cue-count')].some((c) =>
          c.textContent.includes(n + ' / ' + n),
        ),
      n,
    );
  await count(7);
  await button('Undo').click();
  await count(6);
  await cue(original);
  await shot('07-restored');
  await plugins();
  await button('Forget folder').first().click();
  await page.waitForFunction(() => !document.querySelector('.checker'));
  await button('Close plugins').click();
  await close();
  await launch(9327, expected);
  await plugins();
  await button('Import VSS folder…').waitFor();
  assert.equal(await page.locator('.checker').count(), 0);
  await shot('08-forgotten');
  const small = join(root, 'Essai à deux'),
    moved = join(root, 'Déplacé une fois');
  await mkdir(small);
  await writeFile(
    join(small, 'alpha.js'),
    'globalThis.VSSPlugin={Name:"Standalone",HasError(c){return c.Text.includes("ATTENDS") ? "Cible "+VSSCore.CpsTarget : ""}};',
  );
  await button('Import VSS folder…').click({ noWaitAfter: true });
  await pickFolder(small);
  assert.equal(await page.locator('.review input:checked').count(), 1);
  await button('Cancel import').click();
  assert.equal(await page.locator('.checker').count(), 0);
  await button('Import VSS folder…').click({ noWaitAfter: true });
  await pickFolder(small);
  await button('Trust and import').click();
  await page.locator('.checker').waitFor();
  await page
    .locator('summary')
    .filter({ hasText: 'Plugin preferences and settings' })
    .click();
  await page.locator('[aria-label="Plugin CPS target"]').fill('23');
  await button('Run checker').click();
  await page
    .locator('[aria-label="Plugin findings"]')
    .getByText(/Cible 23/)
    .first()
    .waitFor();
  await shot('09-standalone');
  await button('Close plugins').click();
  await close();
  await rename(small, moved);
  await writeFile(
    join(moved, 'broken.js'),
    'globalThis.VSSPlugin={Name:"Broken",HasError(){throw new Error("Broken fixture")}};',
  );
  await launch(9328, expected);
  await plugins();
  await button('Relocate…').click({ noWaitAfter: true });
  await pickFolder(moved);
  assert.equal(await page.locator('.review input:checked').count(), 1);
  await page
    .locator('.review label')
    .filter({ hasText: 'broken.js' })
    .locator('input')
    .check();
  await button('Trust and import').click();
  await button(/^Run enabled/).click();
  await findings().waitFor();
  const report = await findings().innerText();
  console.log('Relocated standalone plus broken rule', report.slice(0, 800));
  assert.match(report, /Cible 23/);
  assert.match(report, /Broken fixture/);
  assert.equal(await page.locator('.checker').count(), 2);
  await shot('10-relocated');
  await button('Forget folder').click();
  await page.waitForFunction(() => !document.querySelector('.checker'));
  await button('Close plugins').click();
  await close();
  await launch(9330, expected);
  const discoverBoth = async (importFirst) => {
    await plugins();
    for (const [i, suffix] of ['bleu', 'vert'].entries()) {
      if (importFirst) {
        const directory = join(root, 'Actions ' + suffix);
        await mkdir(join(directory, 'general'), { recursive: true });
        await writeFile(
          join(directory, 'general', 'general_plugin.js'),
          `
        globalThis.VSSPlugin={Name:"Shared", OnSelectedSubtitle(){SetStatusBarText("${suffix}")}};
        globalThis.Twin={onExecute(){VSSCore.GetFirstSelected().Text+=" ${suffix}";}};
        VSSCore.RegisterJavascriptAction("Twin","Twin action","F8");`,
        );
        await button('Import VSS folder…').click({ noWaitAfter: true });
        await pickFolder(directory);
        await button('Trust and import').click();
      }
      const choice = page
        .locator('.checker button[title*="general_plugin.js"]')
        .nth(i);
      await choice.click();
      await button('Run checker').click();
      await page
        .locator('.general .status-text')
        .filter({ hasText: suffix })
        .waitFor();
    }
    await button('Close plugins').click();
  };
  await discoverBoth(true);
  await command('Settings', 'palette-action-settings');
  await page
    .locator('nav[aria-label="Settings pages"]')
    .getByRole('button', { name: 'Shortcuts', exact: true })
    .click();
  const inputs = page.locator('input[aria-label^="Twin action —"]');
  await inputs.nth(1).waitFor();
  assert.equal(await inputs.count(), 2);
  assert.equal(await inputs.nth(0).inputValue(), '');
  assert.equal(await inputs.nth(1).inputValue(), '');
  const bind = async (i, k) => {
    await inputs.nth(i).fill(k);
    await inputs.nth(i).press('Tab');
  };
  await bind(0, 'F8');
  await bind(1, 'F8');
  await page
    .getByText(/Assigned to Twin action/)
    .first()
    .waitFor();
  assert.equal(await inputs.nth(1).inputValue(), '');
  await shot('11-conflict');
  await bind(1, 'F7');
  assert.equal(await inputs.nth(0).inputValue(), 'F8');
  assert.equal(await inputs.nth(1).inputValue(), 'F7');
  await page
    .locator('dialog[open] footer')
    .getByRole('button', { name: 'Close', exact: true })
    .click();
  async function checkTwin(key, suffix) {
    await text().focus();
    await page.keyboard.press(key);
    await page.getByText(expected + ' ' + suffix, { exact: true }).waitFor();
    await shot('12-' + suffix);
    await page.keyboard.press('Escape');
    await cue(expected);
  }
  await checkTwin('F7', 'vert');
  await checkTwin('F8', 'bleu');
  await close();
  await launch(9331, expected);
  await discoverBoth(false);
  await checkTwin('F8', 'bleu');
  await checkTwin('F7', 'vert');
  await close();
  console.log(
    'Duplicate action IDs and captions, conflict, rebinding and restart PASS',
  );
  console.log('PASS installed Windows WebView2 public VSS workflow');
} catch (e) {
  if (page && !page.isClosed()) {
    console.log(
      await page
        .locator('body')
        .innerText({ timeout: 2000 })
        .then((s) => s.slice(-2400))
        .catch(() => null),
    );
    await shot('failure').catch(() => {});
  }
  throw e;
} finally {
  if (child && child.exitCode === null) child.kill();
  if (browser?.isConnected()) await browser.close();
}
