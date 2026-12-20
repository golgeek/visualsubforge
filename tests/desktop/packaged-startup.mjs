// Inspect unmodified preview builds on a disposable hosted account. The
// native helpers target only this process and its own windows.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir, networkInterfaces, release } from 'node:os';
import { join, resolve } from 'node:path';
import { argv, env, platform, arch } from 'node:process';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { preferences } from '../frontend/ipc-contract-samples.ts';

const run = promisify(execFile);
const mac = platform === 'darwin';
const linux = platform === 'linux';
if (!linux) assert.equal(env.VSF_HOSTED, 'github-hosted');
assert.match(env.VSF_PACKAGE_SHA ?? '', /^[0-9a-f]{40}$/);
const evidence = join(env.RUNNER_TEMP, 'startup');
await mkdir(evidence);
const config = linux
  ? join(env.RUNNER_TEMP, 'language-profile')
  : mac
    ? join(homedir(), 'Library', 'Application Support')
    : env.APPDATA;
const profile = join(config, 'com.golgeek.visualsubforge');
// Refuse to overwrite any existing profile, even on a runner.
await mkdir(config, { recursive: true });
await mkdir(profile);
const settings = join(profile, 'settings-v1.json');
const report = {
  platform,
  arch,
  release: release(),
  source: env.VSF_PACKAGE_SHA,
  locale: linux
    ? 'fr_CA.UTF-8'
    : Intl.DateTimeFormat().resolvedOptions().locale,
  trials: [],
};
const save = () =>
  writeFile(join(evidence, 'receipt.json'), JSON.stringify(report, null, 2));
if (linux) {
  assert.deepEqual(
    Object.keys(networkInterfaces()).filter((name) => name !== 'lo'),
    [],
  );
  assert.deepEqual(
    (await readFile('/proc/net/dev', 'utf8'))
      .trim()
      .split('\n')
      .slice(2)
      .map((line) => line.split(':')[0].trim()),
    ['lo'],
  );
}

// The preview workflow has Node but no frontend dependencies. Read the
// same action and title as the app, including the English fallbacks.
async function nativeLabels(language) {
  const json = async (path) =>
    JSON.parse(
      await readFile(
        new URL('../../src/lib/' + path + '.json', import.meta.url),
        'utf8',
      ),
    );
  const translated = async (feature) => {
    if (language === 'en') return {};
    try {
      return await json('i18n/locales/' + language + '/' + feature);
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw error;
    }
  };
  const { openSubtitles, play } = await json('workspace/action-descriptions');
  const english = await json('i18n/locales/en/fileDialogs');
  const menus = await json('i18n/locales/en/menus');
  const groups = await translated('menus');
  const actions = await translated('actions');
  return {
    file: groups.File ?? menus.File,
    picker: {
      action: actions.openSubtitles ?? openSubtitles.label,
      title: (await translated('fileDialogs')).subtitles ?? english.subtitles,
    },
    playback: {
      group: groups.Playback ?? menus.Playback,
      action: actions.play ?? play.label,
    },
  };
}

async function observe(pid, image, file, picker, playback) {
  if (linux) {
    const { stdout } = await run('xdotool', [
      'search',
      '--all',
      '--onlyvisible',
      '--pid',
      String(pid),
      '--name',
      '^VisualSubForge$',
    ]);
    const id = stdout.trim();
    assert.match(id, /^\d+$/);
    await run('import', ['-window', id, image]);
    await run('wmctrl', ['-ic', '0x' + Number(id).toString(16)]);
    return null; // Inspect the GTK bar and webview together in the PNG.
  }
  const options = {
    timeout: 20000,
    env: {
      ...env,
      VSF_MENU_PID: String(pid),
      VSF_STARTUP_IMAGE: image,
      VSF_FILE_HEADING: file,
      VSF_PICKER_ACTION: picker?.action,
      VSF_PICKER_TITLE: picker?.title,
      VSF_PICKER_IMAGE: picker && join(evidence, picker.image),
      VSF_PLAY_HEADING: playback?.group,
      VSF_PLAY_ACTION: playback?.action,
      VSF_PLAY_IMAGE: playback && join(evidence, playback.image),
    },
  };
  const { stdout } = mac
    ? await run(join(env.RUNNER_TEMP, 'vsf-menus'), [], options)
    : await run(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `
      $ErrorActionPreference = 'Stop'
      Add-Type -TypeDefinition (Get-Content -Raw -LiteralPath 'tests/desktop/WindowsMenus.cs') -ReferencedAssemblies 'System.Drawing.dll'
      [WindowsMenus]::Startup([int]$env:VSF_MENU_PID, $env:VSF_STARTUP_IMAGE)
    `,
        ],
        options,
      );
  return stdout.trim();
}

const trials = [
  ['english', 'en'],
  ['french', 'fr'],
  ['automatic', null],
  ['fallback', 'qaa-ZZ'],
];
// Exercise the unmodified player without depending on runner audio devices.
const subtitle = join(evidence, 'Été 東京.srt');
const source = '1\n00:00:00,000 --> 00:00:01,900\nÉté · 東京\n';
if (!linux) {
  await writeFile(subtitle, source, { flag: 'wx' });
  trials.push(['video-en', 'en', true], ['video-fr', 'fr', true]);
}
for (const [name, language, video] of trials) {
  const appearance = { ...preferences.appearance, uiLanguage: language };
  await writeFile(
    settings,
    JSON.stringify({ ...preferences, appearance, automaticUpdates: false }),
  );
  const image = join(evidence, name + '.png');
  const paths = video
    ? [subtitle, resolve('tests/fixtures/video-color/sdr.mp4')]
    : [];
  const app = spawn(
    mac ? '/usr/bin/sandbox-exec' : argv[2],
    mac
      ? [
          '-p',
          '(version 1)(allow default)(deny network-outbound (remote ip "*:*"))',
          argv[2],
          ...paths,
        ]
      : paths,
    {
      stdio: 'inherit',
      env: linux
        ? {
            ...env,
            XDG_CONFIG_HOME: config,
            LANGUAGE: 'fr_CA',
            LC_ALL: 'fr_CA.UTF-8',
            LANG: 'fr_CA.UTF-8',
          }
        : env,
    },
  );
  const exit = once(app, 'exit', { signal: AbortSignal.timeout(45000) });
  try {
    await Promise.race([wait(6500), exit]);
    assert.equal(app.exitCode, null, 'App exited before capture');
    const labels =
      !linux && (language === 'en' || language === 'fr')
        ? await nativeLabels(language)
        : undefined;
    const picker =
      labels && !video
        ? { ...labels.picker, image: name + '-picker.png' }
        : undefined;
    const playback = video
      ? { ...labels.playback, image: name + '-playing.png' }
      : undefined;
    const heading = await observe(
      app.pid,
      image,
      labels?.file,
      picker,
      playback,
    );
    const [code] = await exit;
    const extra = playback ?? picker;
    if (extra) assert.ok((await readFile(join(evidence, extra.image))).length);
    if (video) assert.equal(await readFile(subtitle, 'utf8'), source);
    report.trials.push({ name, language, heading, picker, playback, code });
    await save();
    assert.equal(code, 0);
    if (!linux && language !== null)
      assert.equal(heading, labels?.file ?? (await nativeLabels('en')).file);
  } finally {
    if (app.exitCode === null) app.kill();
  }
}
