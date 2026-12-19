import { expect, type Locator } from '@playwright/test';

// Follow the same nodes through each paint, including pending and settled states.
// A replacement can lose the user's focus even if the new box happens to fit.
export async function expectStableLayout(
  targets: Locator,
  selector: string,
  action: () => Promise<void>,
) {
  const watch = await targets.evaluateHandle((root, selector) => {
    const nodes = [...root.querySelectorAll(selector)];
    if (!nodes.length) throw new Error('No layout targets');
    const boxes = nodes.map((el) => el.getBoundingClientRect());
    let frame = 0;
    let change = '';
    function sample() {
      for (const [i, el] of nodes.entries()) {
        const before = boxes[i]!;
        const after = el.getBoundingClientRect();
        if (
          !el.isConnected ||
          (['x', 'y', 'width', 'height'] as const).some(
            (k) => Math.abs(before[k] - after[k]) > 1,
          )
        ) {
          change =
            el.tagName +
            '.' +
            el.className +
            ' #' +
            i +
            ' ' +
            (el.isConnected ? JSON.stringify([before, after]) : 'replaced');
          return;
        }
      }
      frame = requestAnimationFrame(sample);
    }
    sample();
    return async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      cancelAnimationFrame(frame);
      return change;
    };
  }, selector);
  try {
    await action();
  } finally {
    const changed = await watch.evaluate((stop) => stop());
    await watch.dispose();
    expect.soft(changed).toEqual('');
  }
}
