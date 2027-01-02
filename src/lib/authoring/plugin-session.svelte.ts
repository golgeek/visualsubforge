import { SvelteMap } from 'svelte/reactivity';
import { DiagnosticError, errorMessage } from '../ui/error-message';
import { pluginFailure } from './plugin-failure';
import { interfaceText } from '../i18n/interface.svelte';
import type { PluginAction } from './plugin-actions';
import {
  pluginManifest,
  chooseFile,
  pluginStart,
  pluginView,
  pluginText,
  pluginCancel,
  type PluginInput,
  type PluginReview,
  type PluginTextChunk,
  type DocumentSnapshot,
} from '../client';
import type { DocumentSession } from '../document/document-session.svelte';

import {
  PluginBatch,
  PluginList,
  type Checker,
  checkerLabel,
} from './plugin-batch.svelte';

const client = {
  chooseFile,
  pluginStart,
  pluginView,
  pluginText,
  pluginCancel,
};
type Context = { session: number; quality: string; cursorMs: number | null };
type Capture = {
  document: DocumentSnapshot;
  session: number;
  quality: string;
  path: string;
  input: string;
};

// This owner retains form/review projections only. The private proposal and Undo
// transaction stay in Rust; DocumentSession alone adopts accepted snapshots.
export class PluginSession {
  batch = $state.raw<PluginBatch | null>(null);
  get path() {
    return this.list.current.path;
  }
  set path(path: string) {
    this.list.choose(path, false);
  }
  get settings() {
    return this.list.current.settings;
  }
  set settings(settings: Checker['settings']) {
    this.list.current.settings = settings;
  }
  scope = $state<'all' | 'selected'>('all');
  includeCursor = $state(true);
  // A preview choice belongs to the current invocation, never to the saved
  // package settings or the next combined check.
  action = $state('');
  private registration = $state.raw<{
    fingerprint: string;
    command: PluginAction | undefined;
  } | null>(null);
  mode = $state<PluginInput['mode']>('check');
  view = $state.raw<PluginReview | null>(null);
  detail = $state.raw<{
    row: number;
    after: boolean;
    chunk: PluginTextChunk;
  } | null>(null);
  pending = $state(false);
  accepting = $state(false);
  choosing = $state(false);
  applyingDraft = $state(false);
  uncertain = $state(false);
  private failure = $state.raw<string | DiagnosticError>('');
  get error() {
    return errorMessage(this.failure);
  }
  set error(message: string) {
    this.failure = message;
  }
  get errorDetail() {
    return this.failure instanceof DiagnosticError ? this.failure.detail : '';
  }
  report(error: unknown) {
    // The persistent preferences warning already provides the reload action.
    this.failure =
      error === this.list.storageError
        ? ''
        : error instanceof DiagnosticError
          ? error
          : errorMessage(error);
  }
  private alive = true;
  private epoch = 0;
  private polling = false;
  private id: number | null = null;
  private retryOf: number | null = null;
  private capture: Capture | null = null;
  constructor(
    private subtitles: DocumentSession,
    private context: () => Context,
    private api = client,
    readonly list = new PluginList(),
  ) {}
  input(
    plugin = this.list.current,
    selection = [...this.subtitles.selectedIds].map(String),
  ): PluginInput {
    const t = interfaceText().getFixedT(null, 'plugins');
    const uint = (value: string, error: 'invalidRs' | 'invalidFilter') => {
      const n = Number(value);
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n > 0xffff_ffff)
        throw new Error(t(error));
      return n;
    };
    const cps = plugin.cps.trim() === '' ? null : Number(plugin.cps);
    if (cps !== null && (!Number.isFinite(cps) || cps <= 0))
      throw new Error(t('invalidCps'));
    const settings: PluginInput['settings'] = {};
    if (plugin.settings.length > 64) throw new Error(t('tooManySettings'));
    for (const item of plugin.settings) {
      if (
        !/^[A-Za-z0-9_]{1,128}$/.test(item.key) ||
        ['constructor', 'prototype', '__proto__'].includes(item.key)
      )
        throw new Error(t('invalidName'));
      if (Object.hasOwn(settings, item.key))
        throw new Error(t('duplicateSetting', { name: item.key }));
      if (item.type === 'number') {
        if (
          item.value.trim() === '' ||
          !Number.isFinite(Number(item.value)) ||
          Math.abs(Number(item.value)) > Number.MAX_SAFE_INTEGER
        )
          throw new Error(t('invalidNumber', { name: item.key }));
        settings[item.key] = Number(item.value);
      } else if (item.type === 'boolean')
        settings[item.key] = item.value === 'true';
      else {
        if (new TextEncoder().encode(item.value).length > 4096)
          throw new Error(t('tooLong', { name: item.key }));
        settings[item.key] = item.value;
      }
    }

    if (this.scope === 'selected' && !selection.length)
      throw new Error(t('selectCues'));
    return {
      mode: this.mode,
      previousCheck: null,
      textSelection: null,
      feedback: null,
      gesture: null,
      trust: $state.snapshot(plugin.trust),
      expectedFingerprint: null,
      retryPreview: null,
      scope: this.scope === 'selected' ? selection : [],
      selection,
      cursorMs: this.includeCursor ? this.context().cursorMs : null,
      settings,
      cpsTarget: cps,
      rsTargetIndex:
        plugin.rs.trim() === '' ? null : uint(plugin.rs, 'invalidRs'),
      sceneFilterOffsetMs: uint(plugin.filter, 'invalidFilter'),
    };
  }
  private selectedRange() {
    const selection = this.subtitles.pluginSelection.read(this.subtitles);
    if (typeof selection !== 'string') return selection;
    const t = interfaceText().getFixedT(null, 'plugins');
    return t(selection, { title: t('title') });
  }
  private invocation(): PluginInput {
    const input = this.input();
    const range = this.selectedRange();
    if (typeof range === 'string') {
      if (this.action || Object.hasOwn(input.settings, 'Action'))
        throw new Error(range);
    } else input.textSelection = range;
    if (this.action) {
      input.settings.Action = this.action;
      input.gesture = this.registration?.command?.gesture ?? null;
      input.expectedFingerprint = this.registration?.fingerprint ?? null;
    } else if (
      this.inspection &&
      !(this.inspection instanceof DiagnosticError)
    ) {
      input.expectedFingerprint = this.inspection.fingerprint;
    }
    input.retryPreview = this.retryOf;
    return input;
  }
  get validation() {
    try {
      this.invocation();
      return '';
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }
  get current() {
    if (!this.capture || this.subtitles.dirty || this.validation) return false;
    const ctx = this.context();
    return (
      (!this.registration?.command ||
        this.list.available(this.registration.command)) &&
      this.capture.document === this.subtitles.snapshot &&
      this.capture.path === this.path &&
      this.capture.session === ctx.session &&
      this.capture.quality === ctx.quality &&
      this.capture.input === JSON.stringify(this.invocation())
    );
  }
  get running() {
    return (
      this.id !== null &&
      (!this.view || ['preparing', 'cancelling'].includes(this.view.phase))
    );
  }
  get canStart() {
    return (
      this.alive &&
      !this.list.loading &&
      !this.pending &&
      !this.accepting &&
      !this.running &&
      !this.batch?.running &&
      !this.list.feedbackRunning &&
      !this.uncertain
    );
  }
  get canRun() {
    return (
      this.canStart &&
      !(this.inspection instanceof DiagnosticError) &&
      (!this.list.current.trust || this.list.current.enabled) &&
      !!this.path &&
      !this.subtitles.dirty &&
      !this.validation
    );
  }
  get canRunEnabled() {
    return this.canStart && this.canClose && !this.subtitles.dirty;
  }
  get canAccept() {
    return (
      this.canRun &&
      this.canClose &&
      this.current &&
      this.view?.phase === 'reviewing' &&
      this.view.mode === 'fix' &&
      this.view.changesTotal > 0
    );
  }
  get canClose() {
    // A failed trust update must stay visible in the dialog.
    return (
      !this.list.saving &&
      !this.accepting &&
      !this.choosing &&
      !this.applyingDraft &&
      !this.uncertain
    );
  }
  private active(epoch: number) {
    return this.alive && epoch === this.epoch;
  }
  private retireBatch() {
    this.batch?.cancel();
    this.batch = null;
  }
  private retire() {
    this.retireBatch();
    if (this.id !== null) void this.api.pluginCancel(this.id).catch(() => {});
    this.id = null;
    this.capture = null;
    this.view = null;
    this.detail = null;
  }
  private fail(error: unknown) {
    this.retire();
    this.report(error);
  }
  // An inspection belongs to this dialog and checker instance. Never copy it
  // into settings, automatic grants, or a new choice at the same path.
  private inspections = new SvelteMap<
    Checker,
    Awaited<ReturnType<typeof pluginManifest>> | DiagnosticError
  >();
  get inspection() {
    return this.inspections.get(this.list.current);
  }
  async inspectManifest() {
    const plugin = this.list.current;
    if (!this.canStart || !plugin.path || plugin.trust) return;
    this.pending = true;
    const epoch = ++this.epoch;
    for (const previous of this.inspections.keys())
      if (!this.list.items.includes(previous))
        this.inspections.delete(previous);
    try {
      const details = await pluginManifest(plugin.path);
      if (!this.active(epoch) || plugin !== this.list.current) return;
      this.inspections.set(plugin, details);
      // Acceptance and retries require the exact input originally submitted.
      if (
        this.batch ||
        (this.view &&
          (!this.current || this.view.fingerprint !== details.fingerprint))
      )
        this.retire();
      this.list.checkedIdentity(plugin, details.fingerprint);
      this.error = '';
    } catch (e) {
      if (!this.active(epoch) || plugin !== this.list.current) return;
      this.retire();
      this.error = '';
      this.inspections.set(
        plugin,
        e instanceof DiagnosticError
          ? e
          : new DiagnosticError(interfaceText().t('plugins:manifestFailed'), e),
      );
      this.list.checkedIdentity(plugin, null);
    } finally {
      if (this.active(epoch)) this.pending = false;
    }
  }
  async pick(append = false) {
    if (!this.canStart) return;
    this.pending = this.choosing = true;
    const epoch = ++this.epoch;
    this.error = '';
    try {
      const path = await this.api.chooseFile('plugin', this.path || null);
      if (!this.active(epoch) || path === null) return;
      this.retire();
      this.list.choose(path, append);
    } catch (e) {
      if (this.active(epoch)) this.report(e);
    } finally {
      if (this.active(epoch)) this.pending = this.choosing = false;
    }
  }
  async applyDraft() {
    if (!this.canStart) return;
    this.pending = this.applyingDraft = true;
    this.retire();
    try {
      const applied = await this.subtitles.apply();
      if (this.alive && !applied)
        this.error = interfaceText().t('plugins:draftChanged');
      return this.alive && applied && !this.subtitles.dirty;
    } catch (e) {
      if (this.alive) this.report(e);
    } finally {
      if (this.alive) this.pending = this.applyingDraft = false;
    }
  }
  get effective() {
    if (this.view && this.current) return this.view.settings;
    if (this.batch?.current() && !this.batch.running && !this.batch.cancelled)
      return this.batch.reports.find((r) => r.path === this.path)?.settings;
    return undefined;
  }
  useSettings() {
    if (!this.canStart || !this.effective) return;
    this.settings = Object.entries(this.effective).map(([key, value]) => ({
      key,
      type:
        typeof value === 'number'
          ? 'number'
          : typeof value === 'boolean'
            ? 'boolean'
            : 'text',
      value: String(value),
    }));
  }

  async runEnabled() {
    if (!this.canRunEnabled) return;
    const enabled = this.list.items.filter((p) => p.path && p.enabled);
    if (!enabled.length) return;
    const document = this.subtitles.snapshot;
    const selected = this.subtitles.selectedIds;
    const selection = [...selected].map(String);
    const { scope, includeCursor } = this;
    const signature = this.list.signature;
    const { session, quality, cursorMs } = this.context();
    const requests = [];
    for (const plugin of enabled) {
      try {
        const info = this.inspections.get(plugin);
        let input: PluginInput | DiagnosticError;
        if (info instanceof DiagnosticError) input = info;
        else {
          input = this.input(plugin, selection);
          input.expectedFingerprint = info?.fingerprint ?? null;
          input.mode = 'check';
        }
        requests.push({
          number: this.list.items.indexOf(plugin) + 1,
          path: plugin.path,
          input,
          changed: () => this.list.checkedIdentity(plugin, null),
        });
      } catch (e) {
        this.error = checkerLabel(plugin.path) + ' · ' + errorMessage(e);
        return;
      }
    }
    ++this.epoch;
    this.retire();
    this.error = '';
    this.batch = new PluginBatch(this.api, () => {
      const ctx = this.context();
      return (
        this.alive &&
        !this.subtitles.dirty &&
        document === this.subtitles.snapshot &&
        selected === this.subtitles.selectedIds &&
        scope === this.scope &&
        signature === this.list.signature &&
        includeCursor === this.includeCursor &&
        (!includeCursor || cursorMs === ctx.cursorMs) &&
        session === ctx.session &&
        quality === ctx.quality
      );
    });
    const batch = this.batch;
    if (enabled.some((p) => p.trust)) {
      this.pending = true;
      try {
        await this.list.saved();
      } catch (e) {
        this.report(e);
        return;
      } finally {
        this.pending = false;
      }
      if (batch !== this.batch || !batch.current()) return;
    }
    await this.batch.run(session, document, requests);
  }
  async retryPreview() {
    if (!this.current || !this.view?.canRetryPreview || this.id === null)
      return;
    await this.launch('fix', this.action, this.id);
  }
  async preview(command: PluginAction) {
    if (!this.list.available(command)) {
      this.error = interfaceText().t('plugins:actionUnavailable');
      return;
    }
    if (
      this.list.handler(command.id) === command &&
      this.subtitles.soleSelectedId === null
    ) {
      this.error = interfaceText().t('plugins:onlyEdited');
      return;
    }
    if (command.id === 'OnSplitSubtitle') {
      const cursor = this.context().cursorMs;
      const cue = this.subtitles.cue;
      if (
        !cue ||
        this.subtitles.soleSelectedId === null ||
        cursor === null ||
        cursor <= cue.startMs ||
        cursor >= cue.endMs
      ) {
        this.error = interfaceText().t('plugins:pauseInCue');
        return;
      }
    }
    this.list.active = this.list.items.indexOf(command.plugin);
    if (!this.canRun) {
      this.error = this.validation || interfaceText().t('plugins:applyFirst');
      return;
    }
    await this.start('fix', command.id, command);
  }
  async start(mode: PluginInput['mode'], action = '', command?: PluginAction) {
    if (!this.canRun) return;
    if (
      action &&
      !command &&
      (mode !== 'fix' ||
        !this.current ||
        !this.view?.general ||
        !Object.hasOwn(this.view.general.actions, action))
    )
      return;
    if (action) {
      const range = this.selectedRange();
      if (typeof range === 'string') {
        this.error = range;
        return;
      }
      // A manifest unchecked for batch runs still allows manual previews.
      // Its palette registration can be absent, but its reviewed code must match.
      const fingerprint = command?.fingerprint ?? this.view?.fingerprint;
      if (
        !fingerprint ||
        (this.inspection &&
          (this.inspection instanceof DiagnosticError ||
            this.inspection.fingerprint !== fingerprint))
      ) {
        this.error = interfaceText().t('plugins:actionUnavailable');
        return;
      }
      this.registration = {
        fingerprint,
        command:
          command ??
          this.list.actions.find(
            (item) => item.plugin === this.list.current && item.id === action,
          ),
      };
    } else this.registration = null;
    if (mode === 'check') this.list.rechecking(this.list.current);
    await this.launch(mode, action, null);
  }
  private async launch(
    mode: PluginInput['mode'],
    action: string,
    retryOf: number | null,
  ) {
    if (!this.canRun) return;
    this.retireBatch();
    this.mode = mode;
    this.action = action;
    this.retryOf = retryOf;
    const input = this.invocation();
    const ctx = this.context();
    const capture: Capture = {
      document: this.subtitles.snapshot,
      session: ctx.session,
      quality: ctx.quality,
      path: this.path,
      input: JSON.stringify(input),
    };
    const epoch = ++this.epoch;
    this.pending = true;
    this.error = '';
    this.view = null;
    this.detail = null;
    try {
      if (input.trust) await this.list.saved();
      // Rust verifies the original failed job during retry admission.
      if (this.id !== null && retryOf === null)
        await this.api.pluginCancel(this.id);
      if (!this.active(epoch)) return;
      this.id = null;
      this.capture = capture;
      if (!this.current)
        throw new Error(interfaceText().t('plugins:reviewChanged'));
      const id = await this.api.pluginStart(
        capture.session,
        capture.document,
        capture.path,
        input,
      );
      if (!this.active(epoch)) {
        await this.api.pluginCancel(id).catch(() => {});
        return;
      }
      this.id = id;
      await this.read(epoch);
    } catch (e) {
      if (this.active(epoch)) this.fail(e);
    } finally {
      if (this.active(epoch)) this.pending = false;
    }
  }
  private async read(
    epoch: number,
    findings = this.view?.findingsOffset ?? 0,
    changes = this.view?.changesOffset ?? 0,
  ) {
    if (this.id === null) return;
    const view = await this.api.pluginView(this.id, findings, changes, 50);
    if (!this.active(epoch)) return;
    if (!this.current) {
      this.fail(interfaceText().t('plugins:reviewChanged'));
      return;
    }
    if (
      view.phase === 'reviewing' &&
      this.view?.phase !== 'reviewing' &&
      view.mode === 'check'
    )
      this.list.register(this.list.current, view);
    this.view = view;
    if (view.error) {
      if (view.problem?.kind === 'packageChanged') {
        if (this.inspection) this.list.checkedIdentity(this.list.current, null);
        else this.list.forgetActions(this.list.current);
      }
      this.error = pluginFailure(view) ?? view.error;
    }
  }
  async poll() {
    if (this.batch && !this.batch.current()) {
      if (this.batch.running) {
        this.batch.cancel();
        return;
      }
      this.retireBatch();
      this.error = interfaceText().t('plugins:inputsChanged');
    }
    if (
      !this.alive ||
      this.pending ||
      this.accepting ||
      this.polling ||
      this.id === null
    )
      return;
    const epoch = this.epoch;
    if (!this.current) {
      this.fail(interfaceText().t('plugins:reviewChanged'));
      return;
    }
    if (
      this.view &&
      !['preparing', 'cancelling', 'reviewing'].includes(this.view.phase)
    )
      return;
    this.polling = true;
    try {
      await this.read(epoch);
    } catch (e) {
      if (this.active(epoch)) this.fail(e);
    } finally {
      this.polling = false;
    }
  }
  async page(findings: number, changes: number) {
    if (!this.canStart || !this.current) return;
    const epoch = ++this.epoch;
    this.pending = true;
    this.detail = null;
    try {
      await this.read(epoch, findings, changes);
    } catch (e) {
      if (this.active(epoch)) this.fail(e);
    } finally {
      if (this.active(epoch)) this.pending = false;
    }
  }
  async text(row: number, after: boolean, offset = 0) {
    if (!this.canStart || !this.current || this.id === null) return;
    const epoch = ++this.epoch;
    this.pending = true;
    try {
      const chunk = await this.api.pluginText(
        this.id,
        row,
        after,
        offset,
        16384,
      );
      if (!this.active(epoch)) return;
      if (!this.current)
        throw new Error(interfaceText().t('plugins:reviewChanged'));
      this.detail = { row, after, chunk };
    } catch (e) {
      if (this.active(epoch)) this.fail(e);
    } finally {
      if (this.active(epoch)) this.pending = false;
    }
  }
  async cancel() {
    if (!this.alive || this.pending || this.accepting || this.id === null)
      return;
    const epoch = ++this.epoch;
    this.pending = true;
    try {
      await this.api.pluginCancel(this.id);
      await this.read(epoch);
    } catch (e) {
      if (this.active(epoch)) this.fail(e);
    } finally {
      if (this.active(epoch)) this.pending = false;
    }
  }
  async reconcile() {
    if (!this.alive || this.pending || this.accepting || !this.uncertain)
      return;
    this.pending = true;
    try {
      await this.subtitles.command({ kind: 'status' });
      if (this.alive) this.uncertain = false;
    } catch (e) {
      if (this.alive)
        this.report(
          new DiagnosticError(interfaceText().t('plugins:refreshFailed'), e),
        );
    } finally {
      if (this.alive) this.pending = false;
    }
  }
  async accept(): Promise<boolean> {
    if (!this.canAccept || this.id === null || !this.capture) return false;
    ++this.epoch;
    this.accepting = true;
    this.error = '';
    try {
      const accepted = await this.subtitles.acceptPlugin(
        this.id,
        this.capture.document,
        this.invocation(),
      );
      if (this.alive && accepted && this.action)
        this.subtitles.pluginSelection.applied(this.subtitles);
      if (this.alive) this.retire();
      return this.alive && accepted;
    } catch (e) {
      if (this.alive) {
        this.fail(e);
        // The request may have committed in Rust even when its reply was lost.
        // Keep this modal open until authoritative state is available again.
        this.uncertain = true;
        try {
          await this.subtitles.command({ kind: 'status' });
          if (this.alive) this.uncertain = false;
        } catch {
          /* Explicit retry remains available in the dialog. */
        }
      }
      return false;
    } finally {
      if (this.alive) this.accepting = false;
    }
  }
  dispose() {
    if (!this.alive) return;
    this.alive = false;
    ++this.epoch;
    this.retire();
  }
}
