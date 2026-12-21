import assert from 'node:assert/strict';
import { join } from 'node:path';

// Exercise the real validation delay while the same field owns focus. Keep
// sampling while WebDriver waits for the localized error and takes a screenshot.
export async function timingRedraw(browser, text, { until, record, evidence }) {
  await until('accepted metrics', () =>
    browser.$('.editor .cue-metrics').isExisting(),
  );
  for (const enlarged of [false, true]) {
    const start = await browser.execute(async (large) => {
      const sheet = new CSSStyleSheet();
      if (large) {
        sheet.replaceSync(
          '.editor :is(button,span,strong,select,small,label,input){font-size:16px!important}.editor textarea{font-size:20px!important}',
        );
        document.adoptedStyleSheets.push(sheet);
      }
      const field = document.querySelector('.editorbar input');
      const original = field.value;
      const paint = () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
      await document.fonts.ready;
      await paint();
      field.focus();
      field.scrollIntoView({ block: 'center' });
      await paint();
      const tracked = [
        ...document.querySelectorAll(
          '.editorbar,.editorbar input,.editor .quality-readout,.editor textarea,.editorfooter,.editorfooter > button,.save-actions button,.save-actions select',
        ),
      ];
      const rect = field.getBoundingClientRect();
      const x = rect.x + rect.width / 2,
        y = rect.y + rect.height / 2;
      const boxes = tracked.map((el) => el.getBoundingClientRect());
      const scroll = [];
      for (let el = field.parentElement; el; el = el.parentElement)
        scroll.push([el, el.scrollLeft, el.scrollTop]);
      const state = {
        frames: 0,
        delta: 0,
        focus: true,
        hit: true,
        scroll: true,
        connected: true,
      };
      let frame;
      const sample = () => {
        state.frames++;
        state.focus &&= document.activeElement === field;
        state.hit &&= document.elementFromPoint(x, y) === field;
        state.scroll &&= scroll.every(
          ([el, left, top]) => el.scrollLeft === left && el.scrollTop === top,
        );
        tracked.forEach((el, i) => {
          state.connected &&= el.isConnected;
          const now = el.getBoundingClientRect();
          for (const k of ['x', 'y', 'width', 'height']) {
            const diff = Math.abs(now[k] - boxes[i][k]);
            if (diff > state.delta) {
              state.delta = diff;
              state.control = [
                el.tagName,
                el.className,
                k,
                boxes[i][k],
                now[k],
              ];
            }
          }
        });
        frame = requestAnimationFrame(sample);
      };
      const input = (value) => {
        field.value = value;
        field.dispatchEvent(new Event('input', { bubbles: true }));
      };
      window.__vsfTimingTrial = {
        invalidRange: () => input('00:63:00,000'),
        restore: () => input(original),
        finish: async () => {
          await paint();
          cancelAnimationFrame(frame);
          return state;
        },
        cleanup: async () => {
          document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
            (s) => s !== sheet,
          );
          delete window.__vsfTimingTrial;
          await paint();
        },
      };
      sample();
      input('00:00:');
      return {
        viewport: [innerWidth, innerHeight],
        language: document.documentElement.lang,
        font: getComputedStyle(field).fontSize,
        controls: tracked.length,
        original,
      };
    }, enlarged);
    const check = (key) =>
      until(key, () =>
        browser.execute((expected) => {
          const message = document.querySelector(
            '#cue-commit-error[role=alert]',
          );
          const field = document.querySelector('.editorbar input');
          return (
            message?.textContent === expected &&
            field.getAttribute('aria-describedby') === message.id
          );
        }, text.t(key)),
      );
    const restore = async () => {
      await browser.execute(() => window.__vsfTimingTrial.restore());
      await until('corrected time', () =>
        browser.execute(
          () =>
            !document.querySelector('#cue-commit-error') &&
            document.querySelector('.editor .cue-metrics') !== null,
        ),
      );
    };
    await check('editor:timeFormat');
    await browser.execute(() => window.__vsfTimingTrial.invalidRange());
    await check('editor:timeRange');
    const name = `timing-${start.language}-${start.viewport[0]}-${enlarged ? 'large' : 'normal'}`;
    const screenshot = name + '.png';
    await browser.saveScreenshot(join(evidence, screenshot));
    await restore();
    const result = await browser.execute(() =>
      window.__vsfTimingTrial.finish(),
    );
    // On small windows the alert is below the fold. Repeat the error after
    // measurements so scrolling for the review cannot mask a layout jump.
    if (start.viewport[0] < 800) {
      await browser.execute(() => window.__vsfTimingTrial.invalidRange());
      await check('editor:timeRange');
      await browser.execute(() =>
        document
          .querySelector('.editorfooter')
          .scrollIntoView({ block: 'end' }),
      );
      result.detail = name + '-alert.png';
      await browser.saveScreenshot(join(evidence, result.detail));
      await restore();
    }
    await browser.execute(() => window.__vsfTimingTrial.cleanup());
    await record({
      step: 'time validation and correction',
      ...start,
      enlarged,
      screenshot,
      ...result,
    });
    if (enlarged) assert.equal(start.font, '16px');
    assert.equal(start.original, '00:00:01,000');
    assert.ok(
      result.frames > 1 &&
        result.delta <= 1 &&
        result.focus &&
        result.hit &&
        result.scroll &&
        result.connected,
      JSON.stringify(result),
    );
  }
}
