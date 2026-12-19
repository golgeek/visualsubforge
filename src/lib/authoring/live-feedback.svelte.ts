import { pluginFailure } from './plugin-failure';
import { interfaceText } from '../i18n/interface.svelte';
import { untrack } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import { LiveColumns } from './live-columns.svelte';
import {
  pluginStart,
  pluginCancel,
  pluginView,
  type PluginReview,
} from '../client';
import type { DocumentSession } from '../document/document-session.svelte';
import type { Checker, PluginList } from './plugin-batch.svelte';
import { PluginSession } from './plugin-session.svelte';

const client = { pluginStart, pluginCancel, pluginView };
type Subscription = {
  plugin: Checker;
  list: PluginList;
  path: string;
  generation: number;
  fingerprint: string;
  name: string;
  columns: LiveColumns;
};

const pause = () => new Promise((resolve) => setTimeout(resolve, 40));

// A subscription is a window-local grant to one *checked version* of a
// package for this document. It cannot be restored by a project or a preset.
export class LiveFeedback {
  private grant = $state.raw<Subscription | null>(null);
  private failure = $state('');
  private result = $state.raw<PluginReview['general']>(null);
  viewport = $state('');
  get columns() {
    return this.grant?.columns;
  }
  private busy = false;
  private latest: (() => void) | null = null;
  private last: { plugin: Checker; cue: number; revision: number } | null =
    null;

  constructor(
    private subtitles: DocumentSession,
    session: () => number,
    quality: () => string,
    blocked: () => boolean,
    private api = client,
  ) {
    // Derive scalars before scheduling. Media status changes on every playback
    // tick and the document can be refreshed without an accepted edit.
    const media = $derived(session());
    const profile = $derived(quality());
    const generation = $derived(subtitles.snapshot.generation);
    const revision = $derived(subtitles.snapshot.revision);
    // Pause on the first uncommitted change. Derive a boolean so additional
    // keystrokes never schedule or serialize a helper request.
    const drafting = $derived(!!this.grant && subtitles.dirty);
    const inputs = $derived.by(() => {
      if (!this.grant) return null;
      return {
        session: media,
        quality: profile,
        cursorMs: null,
        revision,
        signature: this.grant.list.signature,
        grant: this.grant,
      };
    });
    let previous: typeof inputs = null;
    $effect(() => {
      const current = this.grant;
      if (!current) {
        previous = null;
        return;
      }
      const { plugin, list, path } = current;
      if (
        current.generation !== generation ||
        !list.items.includes(plugin) ||
        plugin.path !== path ||
        !plugin.enabled
      ) {
        this.disable();
        return;
      }
      const context = inputs;
      if (!context) return;
      const { signature, revision } = context;
      const cue = subtitles.selected;
      const { columns } = current;
      // Status belongs to one focused cue. Grid helpers always see empty
      // selection, so navigation and playhead gaps leave cached cells valid.
      if (this.last?.cue !== cue) {
        this.last = null;
        this.result = null;
      }
      if (previous !== context) {
        this.result = null;
        untrack(() => columns.cells.clear());
        previous = context;
      }
      if (this.failure || blocked() || drafting) return;
      const viewport = columns.active ? this.viewport : '';
      if (!viewport && (cue === null || untrack(() => this.result))) return;
      const abort = new AbortController();
      const schedule = () => {
        if (
          abort.signal.aborted ||
          this.grant !== current ||
          signature !== list.signature
        )
          return;
        if (this.busy) {
          this.latest = schedule;
          return;
        }
        // Only inspect the viewport that survived rapid navigation. Cache
        // hits may also have arrived while the previous job drained.
        const visible = new SvelteSet<string>(
          viewport ? viewport.split(',').slice(0, 256) : [],
        );
        const rows = [...visible].filter((id) => !columns.cells.has(id));
        const needStatus = cue !== null && !this.result;
        if (!rows.length && !needStatus) return;
        this.busy = list.feedbackRunning = true;
        const modified =
          this.last?.plugin === plugin &&
          this.last.cue === cue &&
          this.last.revision !== revision;
        const input = new PluginSession(
          subtitles,
          () => context,
          undefined,
          list,
        );
        const refresh = async () => {
          // Serialize both kinds of work on the same slot. A grid request
          // never dispatches status callbacks, even when a cue is focused.
          if (needStatus)
            await this.read(
              current,
              input,
              context.session,
              revision,
              cue,
              modified,
              abort.signal,
              [],
              visible,
            );
          while (!abort.signal.aborted && rows.length) {
            await this.read(
              current,
              input,
              context.session,
              revision,
              null,
              false,
              abort.signal,
              rows.splice(0, 64),
              visible,
            );
          }
        };
        void refresh()
          .catch((error) => {
            if (abort.signal.aborted) return;
            this.result = null;
            columns.cells.clear();
            this.failure =
              error instanceof Error ? error.message : String(error);
          })
          .finally(() => {
            this.busy = list.feedbackRunning = false;
            const next = this.latest;
            this.latest = null;
            next?.();
          });
      };
      const timer = setTimeout(schedule, 150);
      return () => {
        clearTimeout(timer);
        abort.abort();
        this.latest = null;
      };
    });
  }

  private async read(
    current: Subscription,
    form: PluginSession,
    session: number,
    revision: number,
    cue: number | null,
    modified: boolean,
    signal: AbortSignal,
    rows: string[],
    visible: ReadonlySet<string>,
  ) {
    const { plugin, fingerprint, path, generation } = current;
    const input = form.input(plugin, cue === null ? [] : [String(cue)]);
    input.scope = rows.length ? rows : input.selection;
    input.feedback = { fingerprint, modified, columns: !!rows.length };
    const id = await this.api.pluginStart(
      session,
      { generation, revision },
      path,
      input,
    );
    try {
      while (!signal.aborted) {
        const view = await this.api.pluginView(id, 0, 0, 1);
        if (signal.aborted) return;
        if (view.phase === 'preparing') {
          await pause();
          continue;
        }
        if (
          view.phase !== 'reviewing' ||
          !view.general ||
          view.fingerprint !== fingerprint ||
          view.mode !== 'check'
        )
          throw new Error(
            pluginFailure(view) || interfaceText().t('plugins:unavailable'),
          );
        if (rows.length) current.columns.update(view.general, rows, visible);
        if (cue !== null) {
          this.last = { plugin, cue, revision };
          this.result ??= view.general;
        }
        return;
      }
    } finally {
      // Rust waits for feedback workers even when the context is stale.
      await this.api.pluginCancel(id);
    }
  }

  get source() {
    return this.grant?.name;
  }
  get status() {
    return this.result?.status;
  }
  get error() {
    return this.failure;
  }
  get enabled() {
    return this.grant?.plugin;
  }

  enable(list: PluginList, view: PluginReview) {
    const plugin = list.current;
    if (
      !plugin.enabled ||
      !view.general ||
      view.phase !== 'reviewing' ||
      view.mode !== 'check' ||
      !view.fingerprint
    )
      return;
    this.disable();
    this.grant = {
      plugin,
      list,
      path: plugin.path,
      generation: this.subtitles.snapshot.generation,
      fingerprint: view.fingerprint,
      columns: new LiveColumns(view.fingerprint, view.general),
      name: view.name || 'VSS',
    };
  }

  retry() {
    this.result = null;
    this.failure = '';
  }
  disable() {
    this.grant = null;
    this.result = null;
    this.failure = '';
    this.last = null;
  }
}
