import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';

for (const language of layoutLocales) {
  const ui = localeText(language);
  const t = ui.getFixedT(null, 'translation');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`memory controls keep target and reference drafts ${language} ${width}x${height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/projects/?referenceTrial=translation&language=' +
          query,
      );
      const panel = page.getByRole('region', { name: t('title') });
      const summary = panel.locator('.memory > button');
      const button = (name: string) =>
        panel.getByRole('button', { name, exact: true });
      const target = panel.getByRole('textbox', { name: t('targetLanguage') });
      await target.fill(' fr-CA ');
      await expect(summary).toHaveAccessibleName(t('memory'));
      await expect(summary).toHaveAttribute('aria-expanded', 'false');
      await summary.press('Enter');
      await expect(summary).toHaveAttribute('aria-expanded', 'true');
      await button(t('createMemory')).focus();
      await page.keyboard.press('Shift+Tab');
      await expect(summary).toBeFocused();
      await page.keyboard.press('Space');
      await expect(summary).toHaveAttribute('aria-expanded', 'false');
      await expect(summary).toBeInViewport();
      await expect(button(t('createMemory'))).toHaveCount(0);
      await summary.press('Enter');
      await button(t('createMemory')).press('Enter');
      await expect(summary).toContainText('Série.vsftm');
      await expect(summary).toBeFocused();
      await expect(target).toHaveValue(' fr-CA ');
      await expect(page.locator('body')).toHaveAttribute(
        'data-picker',
        'createTranslationMemory',
      );
      await button(t('attach')).click();
      await button(t('options')).click();
      const source = panel.getByRole('textbox', { name: t('sourceLanguage') });
      const offset = panel.getByRole('textbox', { name: t('offsetField') });
      await source.fill('es-MX');
      await offset.fill('-');
      await expect(summary).toHaveAttribute('aria-expanded', 'false');
      await summary.press('Enter');
      const locate = button(t('locateMemory'));
      await locate.press('Enter');
      await expect(
        panel.getByText('/backup/Série.vsftm', { exact: true }),
      ).toBeVisible();
      await expect(page.locator('body')).toHaveAttribute(
        'data-memory-action',
        'relocate',
      );
      await expect(locate).toBeFocused();
      await button(t('detachMemory')).press('Enter');
      await expect(summary).toBeFocused();
      await expect(summary).not.toContainText('.vsftm');
      await button(t('attachMemory')).press('Enter');
      await expect(page.locator('body')).toHaveAttribute(
        'data-memory-action',
        'loadMemory',
      );
      await expect(summary).toBeFocused();
      await expect(summary).toContainText('Série.vsftm');
      await expect(source).toHaveValue('es-MX');
      await expect(target).toHaveValue(' fr-CA ');
      await expect(offset).toHaveValue('-');
      await expect(panel.locator('.direction')).not.toContainText('es-MX');
      expect(
        await panel
          .locator('.memory')
          .evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
    });
  }
}

test('cancel memory picker and worker, then retry after a refused file', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.goto('/tests/frontend/projects/?referenceTrial=translation');
  const panel = page.getByRole('region', { name: 'Translation reference' });
  const summary = panel.locator('.memory > button');
  const attach = panel.getByRole('button', { name: 'Attach memory…' });
  await summary.click();
  await page.evaluate(() => {
    document.body.dataset.cancelMemoryPicker = '1';
  });
  await attach.click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-picker',
    'translationMemory',
  );
  await expect(attach).toBeEnabled();
  await expect(page.locator('body')).not.toHaveAttribute(
    'data-memory-action',
    /.+/,
  );
  await page.evaluate(() => {
    delete document.body.dataset.cancelMemoryPicker;
    document.body.dataset.holdMemory = '1';
  });
  await attach.click();
  const cancel = panel.getByRole('button', { name: 'Cancel memory operation' });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await cancel.click();
  await expect(attach).toBeEnabled();
  await expect(summary).not.toContainText('.vsftm');
  await page.evaluate(() => {
    delete document.body.dataset.holdMemory;
    document.body.dataset.memoryError =
      'Unsupported translation memory version';
  });
  await attach.click();
  await expect(panel.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await expect(panel.getByRole('alert')).toContainText(
    'compatible VSF version',
  );
  await expect(summary).not.toContainText('.vsftm');
  await panel.getByRole('button', { name: 'Dismiss' }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(summary).toBeFocused();
  await expect(summary).not.toContainText('.vsftm');
  await page.evaluate(() => {
    delete document.body.dataset.memoryError;
  });
  await attach.click();
  await expect(summary).toContainText('Série.vsftm');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  const detach = panel.getByRole('button', { name: 'Detach memory' });
  await page.evaluate(() => {
    document.body.dataset.rejectDetach = '1';
  });
  await detach.click();
  await panel.getByRole('button', { name: 'Dismiss' }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(summary).toBeFocused();
  await expect(summary).toContainText('Série.vsftm');
  await page.evaluate(() => {
    delete document.body.dataset.rejectDetach;
  });
  await detach.click();
  await expect(summary).not.toContainText('.vsftm');
});

test('refused memory names explain how to retry before publication', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.goto('/tests/frontend/projects/?referenceTrial=translation');
  const panel = page.getByRole('region', { name: 'Translation reference' });
  const summary = panel.locator('.memory > button');
  await summary.click();
  for (const reason of [
    'Choose a new .vsftm file',
    'Output already exists: /Série.vsftm',
  ]) {
    await page.evaluate((reason) => {
      document.body.dataset.memoryError = reason;
    }, reason);
    await panel.getByRole('button', { name: 'Create memory…' }).click();
    const alert = panel.getByRole('alert');
    await expect(alert).toBeInViewport({ ratio: 1 });
    await expect(alert).toContainText('Memory not created');
    await expect(alert).toContainText('new .vsftm');
    const dismiss = panel.getByRole('button', { name: 'Dismiss' });
    await expect(dismiss).toBeInViewport({ ratio: 1 });
    await expect(dismiss).toHaveAccessibleDescription(await alert.innerText());
    await expect(alert).toHaveAccessibleName('');
    await expect(alert.locator('..')).toHaveAttribute('title', reason);
    await expect(summary).not.toContainText('.vsftm');
    await dismiss.click();
    await expect(summary).toBeFocused();
  }
});

test('opening another subtitle removes an undismissed private memory diagnostic', async ({
  page,
}) => {
  await page.goto(
    '/tests/frontend/projects/?referenceTrial=translation&releaseTrial',
  );
  const panel = page.getByRole('region', { name: 'Translation reference' });
  const detail = 'Output already exists: /private/Série.vsftm';
  await page.evaluate((reason) => {
    document.body.dataset.memoryError = reason;
  }, detail);
  await panel.locator('.memory > button').click();
  await panel.getByRole('button', { name: 'Create memory…' }).click();
  await expect(panel.getByRole('alert')).toContainText('Memory not created');
  await expect(page.getByTitle(detail)).toBeVisible();

  await page.evaluate(() => {
    window.dispatchEvent(
      new CustomEvent('trial-action', { detail: 'openSubtitles' }),
    );
  });
  await page.getByRole('button', { name: 'Use in project' }).click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-working-subtitle',
    '/second.srt',
  );
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect(panel.locator('.memory > button')).toBeVisible();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(page.getByTitle(detail)).toHaveCount(0);
});

test('cancel memory acceptance without hiding an unconfirmed creation', async ({
  page,
}) => {
  await page.goto('/tests/frontend/projects/?referenceTrial=translation');
  const panel = page.getByRole('region', { name: 'Translation reference' });
  const summary = panel.locator('.memory > button');
  const alert = panel.getByRole('alert');
  const cancel = panel.getByRole('button', { name: 'Cancel memory operation' });
  await summary.click();
  const pause = async (stage: 'before' | 'after' | 'failure') => {
    await page.evaluate((stage) => {
      document.body.dataset.pauseAcceptance = stage;
    }, stage);
  };
  await pause('before');
  const attach = panel.getByRole('button', { name: 'Attach memory…' });
  await attach.click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-acceptance-paused',
    'before',
  );
  await cancel.click();
  await expect(attach).toBeEnabled();
  await expect(summary).not.toContainText('.vsftm');
  await expect(alert).toHaveCount(0);

  // Real failure followed by Cancel during the status refresh.
  await pause('failure');
  await panel.getByRole('button', { name: 'Create memory…' }).click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-acceptance-paused',
    'failure',
  );
  await cancel.click();
  await expect(alert).toContainText('Creation unconfirmed');
  await expect(summary).not.toContainText('.vsftm');
  await panel.getByRole('button', { name: 'Dismiss' }).click();

  // The write won the race. Refresh the link, but keep the warning about the lost reply.
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.evaluate(() => {
    document.body.dataset.memoryDestination =
      '/production/' + 'episode-'.repeat(22) + '/Série.vsftm';
  });
  await pause('after');
  await panel.getByRole('button', { name: 'Create memory…' }).click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-acceptance-paused',
    'after',
  );
  await cancel.click();
  await expect(summary).toContainText('Série.vsftm');
  await expect(alert).toContainText('Creation unconfirmed');
  await expect(alert).toBeInViewport({ ratio: 1 });
});

test('memory collapse recovers a delayed scroll once and yields to user input', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 300 });
  await page.goto('/tests/frontend/projects/?referenceTrial=translation');
  const panel = page.getByRole('region', { name: 'Translation reference' });
  const button = panel.locator('.memory > button');
  const collapse = async () => {
    await button.scrollIntoViewIfNeeded();
    await button.press('Enter');
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Space');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(button).toBeFocused();
  };
  // Model the late nested-pane scroll observed through AT-SPI. The button
  // keeps focus. Check that the injected movement really clipped it first.
  const clip = async (wheel: boolean) => {
    const clipped = await panel.evaluate(async (pane, wheel) => {
      const frame = () =>
        new Promise<void>((done) => requestAnimationFrame(() => done()));
      await frame();
      await frame();
      if (wheel)
        pane.dispatchEvent(
          new WheelEvent('wheel', { bubbles: true, deltaY: -120 }),
        );
      pane.scrollTop = 0;
      const hidden =
        pane.querySelector('.memory > button')!.getBoundingClientRect().top >=
        pane.getBoundingClientRect().bottom;
      await frame();
      await frame();
      return hidden;
    }, wheel);
    expect(clipped).toBe(true);
  };
  await collapse();
  await clip(false);
  await expect(button).toBeInViewport({ ratio: 1 });
  await expect(button).toBeFocused();
  await clip(false);
  await expect(button).not.toBeInViewport();
  await collapse();
  await clip(true);
  await expect(button).not.toBeInViewport();
  await expect(button).toBeFocused();
});

test('memory focus recovery uses the latest observation and stops promptly', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
  await page.goto('/tests/frontend/projects/?referenceTrial=translation');
  const panel = page.getByRole('region', { name: 'Translation reference' });
  const button = panel.locator('.memory > button');
  await button.focus();
  await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'));
  // Deliver visibility records in batches, independently of the rendering clock.
  const probe = await button.evaluateHandle((button) => {
    const observers = new Set<IntersectionObserver>();
    let scrolls = 0;
    let report: (...ratios: number[]) => void;
    button.scrollIntoView = () => scrolls++;
    window.IntersectionObserver = class extends IntersectionObserver {
      constructor(
        private callback: IntersectionObserverCallback,
        options?: IntersectionObserverInit,
      ) {
        super(callback, options);
      }
      override observe(node: Element) {
        if (node !== button) return super.observe(node);
        observers.add(this);
        report = (...ratios) =>
          this.callback(
            ratios.map(
              (intersectionRatio) =>
                ({
                  target: node,
                  intersectionRatio,
                }) as IntersectionObserverEntry,
            ),
            this,
          );
      }
      override disconnect() {
        observers.delete(this);
        super.disconnect();
      }
    };
    return {
      active: () => observers.size > 0,
      collapse: (detail = 0) => {
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        button.dispatchEvent(
          new MouseEvent('click', { bubbles: true, detail }),
        );
        return observers.size > 0;
      },
      report: (...ratios: number[]) => {
        report(...ratios);
        return scrolls;
      },
    };
  });
  const active = () => probe.evaluate((p) => p.active());
  const collapse = () => probe.evaluate((p) => p.collapse());
  expect(await probe.evaluate((p) => p.collapse(1))).toBe(false);
  expect(await collapse()).toBe(true);
  expect(await probe.evaluate((p) => p.report(0, 1))).toBe(0);
  expect(await probe.evaluate((p) => p.report(1, 0))).toBe(1);
  expect(await active()).toBe(false);
  expect(await probe.evaluate((p) => p.report(0))).toBe(1);

  expect(await collapse()).toBe(true);
  await page.clock.runFor(1199);
  expect(await active()).toBe(true);
  await page.clock.runFor(1);
  expect(await active()).toBe(false);
  for (const type of [
    'keydown',
    'pointerdown',
    'wheel',
    'touchstart',
    'resize',
    'blur',
  ]) {
    expect(await collapse()).toBe(true);
    if (type === 'keydown') await page.keyboard.press('Shift');
    else
      await page.evaluate(
        (type) => window.dispatchEvent(new Event(type)),
        type,
      );
    expect(await active(), type).toBe(false);
  }
  expect(await collapse()).toBe(true);
  await button.blur();
  expect(await active()).toBe(false);
  expect(await collapse()).toBe(false);

  await button.focus();
  expect(await collapse()).toBe(true);
  // Isolate component teardown from the blur listener.
  await button.evaluate((el) =>
    window.addEventListener(
      'blur',
      (event) => {
        if (event.target === el) event.stopImmediatePropagation();
      },
      true,
    ),
  );
  await page
    .locator('header.toolbar')
    .getByRole('button', { name: /issues$/ })
    .dispatchEvent('click');
  await expect(panel).toHaveCount(0);
  expect(await active()).toBe(false);
});
