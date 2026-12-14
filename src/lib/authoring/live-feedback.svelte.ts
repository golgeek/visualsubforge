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
};

const pause = () => new Promise((resolve) => setTimeout(resolve, 40));

// A subscription is a window-local grant to one *checked version* of a
// package for this document. It cannot be restored by a project or a preset.
export class LiveFeedback {
  private grant = $state.raw<Subscription | null>(null);
  private failure = $state('');
  private result = $state.raw<PluginReview['general']>(null);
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
    $effect(() => {
      const current = this.grant;
      if (!current) return;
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
      this.result = null;
      if (this.failure || blocked()) return;
      const cue = subtitles.selected;
      if (cue === null) return;
      const context = { session: media, quality: profile, cursorMs: null };
      const signature = list.signature;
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
        void this.read(
          current,
          input,
          context.session,
          revision,
          cue,
          modified,
          abort.signal,
        )
          .catch((error) => {
            if (!abort.signal.aborted) this.failure = String(error);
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
    cue: number,
    modified: boolean,
    signal: AbortSignal,
  ) {
    const { plugin, fingerprint, path, generation } = current;
    const input = form.input(plugin, [String(cue)]);
    input.scope = input.selection;
    input.feedback = { fingerprint, modified };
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
            view.error || 'Live feedback unavailable. Check this plugin again.',
          );
        this.last = { plugin, cue, revision };
        this.result = view.general;
        return;
      }
    } finally {
      await this.api.pluginCancel(id);
      // Do not admit another job while the cancelled helper is exiting.
      while ((await this.api.pluginView(id, 0, 0, 1)).phase === 'cancelling')
        await pause();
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
      name: view.name || 'VSS',
    };
  }

  retry() {
    this.failure = '';
  }
  disable() {
    this.grant = null;
    this.result = null;
    this.failure = '';
    this.last = null;
  }
}
