import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { preferences } from '../frontend/ipc-contract-samples.ts';
import { createTranslator } from '../../src/lib/i18n/language.ts';
import { makeClip } from './live-playback.mjs';

export async function localizedPlayback({
  root,
  original,
  evidence,
  launch,
  menu,
  invoke,
  documentIs,
  until,
  record,
  quit,
}) {
  const media = () =>
    invoke('media_action', { action: { kind: 'status' }, session: 0 });
  for (const language of ['en', 'fr']) {
    const profile = join(root, language);
    await mkdir(profile);
    const clip = await makeClip(profile, { multipleTracks: true });
    const subtitles = join(profile, 'Épisode 東京.srt');
    await writeFile(subtitles, original, { flag: 'wx' });
    const initial = structuredClone(preferences);
    initial.automaticUpdates = false;
    initial.appearance.uiLanguage = language;
    await writeFile(
      join(profile, 'settings-v1.json'),
      JSON.stringify(initial),
      { flag: 'wx' },
    );
    const browser = await launch(
      [
        { kind: 'subtitles', path: subtitles },
        { kind: 'media', path: clip },
      ],
      profile,
    );
    await browser.setWindowSize(1100, 720);
    assert.ok(
      (await media()).available,
      'Build with desktop-e2e,media-prototype',
    );
    const t = createTranslator(language).getFixedT(null, 'playback');
    await menu('openSubtitles');
    const doc = await documentIs(
      'Unicode source',
      (d) => d.loaded && d.cues[0]?.text === '<i>世界</i>',
    );
    await menu('openMedia');
    const opened = await until('native video ready', async () => {
      const m = await media();
      assert.equal(m.openFailure ?? null, null);
      assert.equal(m.error, null);
      return (
        m.loaded &&
        m.videoOutputConfigured &&
        m.audioTrack !== null &&
        m.paused &&
        !m.seeking &&
        m
      );
    });
    await record({ step: 'native video ready', language, opened });
    assert.deepEqual(
      opened.audioTracks.map((track) => track.title),
      ['Français', '日本語', null],
    );
    const group = browser.$('.transport .strip > .controls:first-child');
    assert.equal(await group.getAttribute('aria-label'), t('playback'));
    const control = (key) =>
      group.$('button[aria-label=' + JSON.stringify(t(key)) + ']');
    const ready = async (key) =>
      until(
        'localized ' + key,
        async () =>
          (await control(key).isExisting()) &&
          (await control(key).getAttribute('aria-disabled')) !== 'true',
      );
    await ready('play');
    await until('waveform and scene analysis', () =>
      browser.execute(
        () =>
          !document.querySelector('.wave-message, .wave progress') &&
          !!document.querySelector('.wavecanvas > canvas')?.width,
      ),
    );
    for (const enlarged of [false, true]) {
      // The isolated app exits after this second pass.
      if (enlarged)
        await browser.execute(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(
            '.transport :is(label,span:not(.sr-only),b,output,select){font-size:16px!important}',
          );
          document.adoptedStyleSheets.push(sheet);
        });
      for (const [width, height] of [
        [1100, 720],
        [400, 300],
      ]) {
        await browser.setWindowSize(width, height);
        await browser.execute(async () => {
          await document.fonts.ready;
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
          const select = document.querySelector('.transport select');
          select.scrollIntoView({ block: 'center', inline: 'nearest' });
          select.focus({ preventScroll: true });
        });
        for (const target of [
          opened.audioTracks[2],
          opened.audioTracks[width === 1100 ? 1 : 0],
        ]) {
          const before = (await media()).audioTrack;
          assert.notEqual(before, target.id);
          const label = target.title ?? t('unnamedTrack', { id: target.id });
          const selector = browser.$('.transport select');
          assert.equal(await selector.getAttribute('aria-label'), t('track'));
          await monitorTransport(browser, true);
          // Dispatch a DOM change so the native OS picker is not required.
          // Verify the selected stream independently against the running player.
          await browser.execute((id) => {
            const el = document.querySelector('.transport select');
            el.value = String(id);
            el.dispatchEvent(new Event('change', { bubbles: true }));
          }, target.id);
          await until('confirmed audio track', async () => {
            const status = await media();
            assert.equal(status.session, opened.session);
            assert.equal(status.error, null);
            return (
              status.audioTrack === target.id &&
              (await selector.getValue()) === String(target.id) &&
              (await selector.getAttribute('title')) === label &&
              (await selector.getAttribute('aria-disabled')) !== 'true'
            );
          });
          const trackShot = `transport-${language}-${width}-${target.title ? 'track' : 'unnamed'}${enlarged ? '-large' : ''}.png`;
          await browser.saveScreenshot(join(evidence, trackShot));
          const trackResult = await browser.execute(async () => {
            await new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            );
            return window.__vsfTransportTrial();
          });
          await record({
            step: 'audio track confirmed',
            language,
            width,
            enlarged,
            before,
            target,
            label,
            screenshot: trackShot,
            ...trackResult,
          });
          assert.ok(
            trackResult.frames > 1 &&
              trackResult.delta <= 1 &&
              trackResult.connected &&
              trackResult.focus &&
              trackResult.scroll &&
              trackResult.hit,
            JSON.stringify(trackResult),
          );
        }
        await browser.execute(() => {
          const button = document.querySelector(
            '.transport .strip > .controls:first-child button',
          );
          button.scrollIntoView({ block: 'center', inline: 'nearest' });
          button.focus({ preventScroll: true });
        });
        const stage = async (key, name) => {
          await ready(key);
          const screenshot = `transport-${language}-${width}-${name}${enlarged ? '-large' : ''}.png`;
          await browser.saveScreenshot(join(evidence, screenshot));
          const m = await media();
          assert.equal(m.session, opened.session);
          assert.equal(m.error, null);
          assert.equal(m.subtitlePreviewError, null);
          await record({
            step: 'localized playback',
            language,
            width,
            key,
            enlarged,
            screenshot,
            position: m.positionSeconds,
            runState: m.runState,
            rendered: m.renderedFrames,
          });
          return m;
        };
        if (enlarged)
          assert.equal(
            await browser.execute(
              () =>
                getComputedStyle(document.querySelector('.clocks output'))
                  .fontSize,
            ),
            '16px',
          );
        const start = await stage('play', 'idle');
        await monitorTransport(browser);
        await control('play').click();
        await until('advancing video', async () => {
          const m = await media();
          return !m.paused && m.positionSeconds > 0.35;
        });
        const playing = await stage('pause', 'playing');
        if (playing.swapCounterAvailable || playing.renderedFrames > 0)
          assert.ok(playing.renderedFrames > start.renderedFrames);
        await control('pause').click();
        const paused = await stage('resume', 'paused');
        assert.ok(paused.paused);
        await control('resume').click();
        await until('resumed video', async () => {
          const m = await media();
          return !m.paused && m.positionSeconds > paused.positionSeconds + 0.15;
        });
        await until('video crossed the last cue', async () => {
          const m = await media();
          return (
            m.positionSeconds > 3.1 &&
            !m.paused &&
            (await browser.$('.editor textarea:disabled').isExisting())
          );
        });
        await ready('stop');
        // A WebDriver click focuses Stop. Send the menu event to keep focus
        // on Play while the label returns from Pause to Play.
        await menu('stopPlayback');
        await ready('play');
        assert.equal((await media()).runState, 'idle');
        const result = await browser.execute(async () => {
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
          return window.__vsfTransportTrial();
        });
        await record({
          step: 'transport layout',
          language,
          width,
          enlarged,
          ...result,
        });
        assert.ok(
          result.frames > 1 &&
            result.cue &&
            result.gap &&
            result.delta <= 1 &&
            result.connected &&
            result.focus &&
            result.hit &&
            result.scroll,
          JSON.stringify(result),
        );
      }
    }
    const after = await documentIs(
      'unchanged subtitles',
      (d) =>
        d.loaded &&
        d.generation === doc.generation &&
        d.revision === doc.revision &&
        !d.dirty,
    );
    assert.deepEqual(after.cues, doc.cues);
    await quit();
    assert.equal(await readFile(subtitles, 'utf8'), original);
  }
}

// Follow the same controls across the actual asynchronous player replies.
async function monitorTransport(browser, track = false) {
  await browser.execute((track) => {
    const strip = document.querySelector('.transport .strip');
    const nodes = [
      ...strip.querySelectorAll(
        '.controls button,.play-state,.clocks output,select',
      ),
    ];
    const boxes = nodes.map((el) => el.getBoundingClientRect());
    const button = track ? strip.querySelector('select') : nodes[0],
      rect = button.getBoundingClientRect();
    const x = rect.x + rect.width / 2,
      y = rect.y + rect.height / 2;
    const offsets = [];
    for (let el = button; el; el = el.parentElement)
      offsets.push([el, el.scrollLeft, el.scrollTop]);
    const state = {
      frames: 0,
      delta: 0,
      focus: true,
      hit: true,
      scroll: true,
      connected: true,
    };
    let frame;
    function sample() {
      state.frames++;
      if (document.querySelector('.editor textarea:disabled')) state.gap = true;
      else state.cue = true;
      state.focus &&= document.activeElement === button;
      state.hit &&= button.contains(document.elementFromPoint(x, y));
      state.scroll &&= offsets.every(
        ([el, left, top]) => el.scrollLeft === left && el.scrollTop === top,
      );
      nodes.forEach((el, i) => {
        state.connected &&= el.isConnected;
        const now = el.getBoundingClientRect();
        for (const k of ['x', 'y', 'width', 'height']) {
          const diff = Math.abs(now[k] - boxes[i][k]);
          if (diff > state.delta) {
            state.delta = diff;
            state.control = [i, k, boxes[i][k], now[k]];
          }
        }
      });
      frame = requestAnimationFrame(sample);
    }
    sample();
    window.__vsfTransportTrial = () => {
      cancelAnimationFrame(frame);
      delete window.__vsfTransportTrial;
      return state;
    };
  }, track);
}
