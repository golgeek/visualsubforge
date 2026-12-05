import type { SceneSnapshot, TimingFixView } from '../../src/lib/client';
import { sceneView } from './ipc-contract-samples';

export function snapshot(coverage: SceneSnapshot['coverage']): SceneSnapshot {
  return { ...sceneView.snapshot, coverage };
}

export function timingSnapshot(
  coverage: TimingFixView['coverage'],
): SceneSnapshot {
  if (coverage === 'partial') return snapshot('quick');
  if (
    coverage === 'unavailable' ||
    coverage === 'reduced' ||
    coverage === 'noMedia'
  )
    return snapshot(coverage);
  return snapshot('complete');
}

/** The same joint planner serves both the shot-change and duration launchers. */
export async function checkOptIn(
  host: Element,
  button: (name: string) => HTMLButtonElement,
  until: (check: () => boolean) => Promise<void>,
  showCoverage: (coverage: TimingFixView['coverage']) => Promise<void>,
) {
  const apply = () => host.querySelector<HTMLButtonElement>('.apply');
  const none = () =>
    apply()?.textContent?.trim() === 'Apply 0 changes' && !!apply()?.disabled;
  for (const coverage of ['unavailable', 'partial'] as const) {
    await showCoverage(coverage);
    await until(none);
    if (!host.textContent?.includes('Provisional'))
      throw new Error('Missing provisional row labels');
    const first = host.querySelector<HTMLInputElement>(
      '.change input[type=checkbox]',
    )!;
    if (first.checked) throw new Error('Provisional unit was preselected');
    first.click();
    await until(
      () =>
        apply()?.textContent?.trim() === 'Apply 1 change' && !apply()?.disabled,
    );
    await until(() => host.querySelectorAll('.ghosts .ghost').length === 1);
    button('Restore default selection').click();
    await until(none);
    await showCoverage('checked');
    await until(() => !button('Apply 2 changes').disabled);
  }
}
