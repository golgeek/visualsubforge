import { interfaceText } from '../i18n/interface.svelte';
import { SvelteMap } from 'svelte/reactivity';
import type { PluginReview } from '../client';

type Summary = NonNullable<PluginReview['general']>;
type Column = {
  title: string;
  label: string;
  index: number;
  visible: boolean;
  width: number;
};
const bounded = (value: number) =>
  Math.max(56, Math.min(360, Math.round(value)));
const key = 'vsf-live-columns-v1';

// Only display choices live here. Loading them can never authorize a script.
function preferences(): unknown[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value.slice(0, 16) : [];
  } catch {
    return [];
  }
}

export class LiveColumns {
  readonly items = $state<Column[]>([]);
  readonly visible = $derived(this.items.filter((c) => c.visible));
  readonly active = $derived(this.visible.length > 0);
  readonly cells = new SvelteMap<string, Summary['grid'][number][1]>();
  private timer?: ReturnType<typeof setTimeout>;
  constructor(
    private fingerprint: string,
    summary: Summary,
  ) {
    const saved = preferences().find(
      (entry) => Array.isArray(entry) && entry[0] === fingerprint,
    );
    const choices: unknown[] =
      Array.isArray(saved) && Array.isArray(saved[1]) ? saved[1] : [];
    this.items = summary.columns.map(([title], index) => {
      const choice = choices[index];
      const same = Array.isArray(choice) && choice[0] === title;
      const name =
        summary.columnLabels?.[index] ||
        title ||
        interfaceText().t('table:vssColumn', { number: index + 1 });
      const suffix =
        (summary.columnLabels ?? summary.columns.map(([t]) => t)).filter(
          (t) => t === (summary.columnLabels?.[index] ?? title),
        ).length > 1
          ? ' #' + (index + 1)
          : '';
      const estimate = /pixels?|balance/i.test(title) ? '≈ ' : '';
      return {
        title,
        index,
        label: estimate + name + suffix,
        visible: same && choice[1] === true,
        width: bounded(
          same && Number.isFinite(choice[2])
            ? Number(choice[2])
            : (summary.widths[index] || 72) + 20,
        ),
      };
    });
  }
  private save() {
    const saved = preferences().filter(
      (entry) => Array.isArray(entry) && entry[0] !== this.fingerprint,
    );
    saved.unshift([
      this.fingerprint,
      this.items.map((c) => [c.title, c.visible, c.width]),
    ]);
    try {
      localStorage.setItem(key, JSON.stringify(saved.slice(0, 16)));
    } catch {
      /* A read-only profile still allows session changes. */
    }
  }
  toggle(index: number, visible: boolean) {
    this.items[index]!.visible = visible;
    this.save();
  }
  resize(index: number, width: number) {
    if (!Number.isFinite(width) || !this.items[index]) return;
    this.items[index]!.width = bounded(width);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), 150);
  }
  update(summary: Summary, requested: string[], visible: ReadonlySet<string>) {
    if (
      summary.columns.length !== this.items.length ||
      summary.columns.some(([title], i) => title !== this.items[i]?.title) ||
      summary.grid.length !== requested.length ||
      summary.grid.some(
        ([id, cells], index) =>
          id !== requested[index] || cells.length !== this.items.length,
      )
    )
      throw new Error(interfaceText().t('plugins:changed'));
    for (const [id, cells] of summary.grid) this.cells.set(id, cells);
    // Hits are absent from this batch. Protect them as well as arriving
    // rows, or scrolling back to old cells can evict part of the viewport.
    for (const id of this.cells.keys()) {
      if (this.cells.size <= 256) break;
      if (!visible.has(id)) this.cells.delete(id);
    }
  }
}
