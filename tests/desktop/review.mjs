// Native workflow helpers operate production review controls only. Read-only
// status observes acceptance; no edit/accept IPC is synthesized here.
export async function setReviewScope(browser, value) {
  await browser.execute((value) => {
    const owner =
      document.querySelector('dialog[open][aria-labelledby="shift-title"]') ??
      document.querySelector('[aria-label="Review panel"]');
    const input = owner?.querySelector('[aria-label="Review scope"]');
    if (!input) throw new Error('Review scope unavailable');
    input.value = value;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
export async function closeReview(browser, until) {
  const shift = await browser.$('dialog[open][aria-labelledby="shift-title"]');
  const panel = (await shift.isExisting())
    ? shift
    : await browser.$('[aria-label="Review panel"]');
  await until('review acknowledgment finished', () =>
    panel.$('button=Close').then((button) => button.isEnabled()),
  );
  await (await panel.$('button=Close')).click();
  await until('review closed', async () => !(await panel.isExisting()));
}
export async function acceptReview(browser, status, until) {
  const revision = (await status()).revision;
  const shift = await browser.$('dialog[open][aria-labelledby="shift-title"]');
  const isShift = await shift.isExisting();
  const button = isShift
    ? await shift.$('.apply')
    : await browser.$('[aria-label="Review panel"] .timing-review .apply');
  await until('current timing subset', () => button.isEnabled());
  await button.click();
  await until(
    'timing acceptance revision',
    async () => (await status()).revision === revision + 1,
  );
  if (isShift)
    await until('shift dialog closed', async () => !(await shift.isExisting()));
  else await closeReview(browser, until);
}
