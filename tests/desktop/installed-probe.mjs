import { chromium } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import assert from 'node:assert/strict';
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
const first = 'Léa, attends ici.',
  expected = 'Léa, ATTENDS ici.';
let child, page, browser;
const cmd = (text) =>
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', text],
    {
      timeout: 30000,
      env: { ...process.env, VSF_PROBE_PACK: pack },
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
async function launch(port, value = first) {
  child = spawn(exe, ['--', source], {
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
try {
  await launch(9324);
  await plugins();
  await button('Import VSS folder…').click({ noWaitAfter: true });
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
 $edit=$all | Where-Object {$_.Current.Name -match '^Folder( name)?:$' -or $_.Current.AutomationId -eq '1148'} | Where-Object { $_.GetSupportedPatterns().ProgrammaticName -contains 'ValuePatternIdentifiers.Pattern' } | Select-Object -First 1
 if($edit){
   $edit.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($env:VSF_PROBE_PACK)
 }else{
   Add-Type -AssemblyName System.Windows.Forms
   $dialog.SetFocus()
   [System.Windows.Forms.SendKeys]::SendWait('%d')
   Start-Sleep -Milliseconds 500
   $address=$u::FocusedElement
   Write-Host 'Focus after Alt+D' $address.Current.Name $address.Current.AutomationId
   if($address.Current.ProcessId -ne $dialog.Current.ProcessId) {throw 'Expected address field in picker'}
   $address.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($env:VSF_PROBE_PACK)
   [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
   Start-Sleep -Milliseconds 900
 }
 $ok=$dialog.FindFirst($deep,[Windows.Automation.PropertyCondition]::new($u::AutomationIdProperty,'1'))
 Write-Host $ok.Current.Name
 $ok.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
 `),
  );
  await button('Trust and import').waitFor();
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
  const findings = page.locator('[aria-label="Combined findings"]');
  await findings.waitFor({ timeout: 45000 });
  console.log('Combined', (await findings.innerText()).slice(0, 800));
  await findings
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
  await page.keyboard.press('Control+k');
  await page
    .locator('button[id^="palette-plugin-"]')
    .filter({ hasText: 'Toggle case' })
    .click();
  await page.getByText(expected, { exact: true }).first().waitFor();
  await shot('03-selection');
  await button('Apply all changes').click();
  await cue(expected);
  await button('Undo').click();
  await cue(first);
  await button('Redo').click();
  await cue(expected);
  await page.keyboard.press('Control+s');
  await button(/^Save subtitles only/).click();
  for (let i = 0; i < 60; ++i) {
    if ((await readFile(source, 'utf8')).includes(expected)) break;
    await delay(250);
  }
  assert.ok((await readFile(source, 'utf8')).includes(expected));
  await close();
  await launch(9326, expected);
  await shot('04-reopened');
  await close();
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
