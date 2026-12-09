export type Platform = 'mac' | 'windows' | 'linux' | 'other';

export function detectPlatform(): Platform {
  const visitor = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };
  const ua = visitor.userAgent;
  const platform = visitor.userAgentData?.platform || visitor.platform || ua;
  if (
    /iPhone|iPad|iPod|Android/i.test(ua) ||
    (/Mac/i.test(platform) && navigator.maxTouchPoints > 1)
  )
    return 'other';
  if (/mac/i.test(platform)) return 'mac';
  if (/win/i.test(platform)) return 'windows';
  if (/linux|x11/i.test(platform)) return 'linux';
  return 'other';
}

if (detectPlatform() === 'mac') {
  for (const chip of document.querySelectorAll<HTMLElement>(
    '[data-shortcut][data-mac-keys]',
  )) {
    const keys: string[] = JSON.parse(chip.dataset.macKeys ?? '[]');
    const label = chip.dataset.macLabel;
    if (!keys.length || !label) continue;
    chip.replaceChildren(
      ...keys.map((key) => {
        const kbd = document.createElement('kbd');
        kbd.textContent = key;
        return kbd;
      }),
    );
    chip.setAttribute('aria-label', label);
  }
}

for (const button of document.querySelectorAll<HTMLButtonElement>(
  '[data-copy]',
)) {
  const pre = button.parentElement?.querySelector('pre');
  if (!pre) continue;
  const original = button.textContent;
  let timer: ReturnType<typeof setTimeout>;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(
        pre.dataset.copyText ?? pre.textContent ?? '',
      );
      button.textContent = button.dataset.copied ?? original;
      clearTimeout(timer);
      timer = setTimeout(() => {
        button.textContent = original;
      }, 1400);
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(pre);
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  });
}
