import { settingsFailureText } from './settings-failure';
import { interfaceText } from '../i18n/interface.svelte';
import { DiagnosticError } from '../ui/error-message';
import { tick } from 'svelte';
import {
  getPreferences,
  getQualitySettings,
  getLanguageWords,
  savePreferences,
  type QualitySettingsData,
  type Preferences,
  type QualityProfile,
} from '../client';
import { shortcutError } from '../workspace/shortcut-settings';
const api = {
  getPreferences,
  getQualitySettings,
  getLanguageWords,
  savePreferences,
};
const copy = (value: Preferences): Preferences =>
  structuredClone($state.snapshot(value));
const identity = (value: unknown) =>
  JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([a], [b]) => a.localeCompare(b)),
        )
      : item,
  );

// Same units as the Rust merger. Carry only local intent onto a new checkpoint.
const sections = [
  ['appearance'],
  ['shortcuts'],
  ['quality', 'timing'],
  ['showQualityMetrics'],
  ['zoomWaveformToCue'],
  ['autoScanScenes', 'sceneDetail'],
  ['reviewName'],
  ['reviewDisplay'],
] as const;
function carryEdits(
  from: Preferences,
  to: Preferences,
  latest: Preferences,
): Preferences {
  const next = copy(latest);
  for (const section of sections) {
    if (section.some((key) => identity(from[key]) !== identity(to[key]))) {
      for (const key of section) Object.assign(next, { [key]: to[key] });
    }
  }
  const key = (word: string) =>
    word.replaceAll('’', "'").normalize().toLowerCase().normalize();
  for (const language of ['englishUs', 'french'] as const) {
    const before = new Set(from.personalWords[language]);
    const after = new Set(to.personalWords[language]);
    const removed = new Set(
      [...before].filter((word) => !after.has(word)).map(key),
    );
    const kept = next.personalWords[language].filter(
      (word) => after.has(word) || !removed.has(key(word)),
    );
    const present = new Set(kept.map(key));
    next.personalWords[language] = [
      ...kept,
      ...to.personalWords[language].filter(
        (word) => !before.has(word) && !present.has(key(word)),
      ),
    ];
  }
  return copy(next);
}
type Receipt = Awaited<ReturnType<typeof savePreferences>>;
export const SETTINGS_DELAY_MS = 250;
/** Dialog draft and confirmed preference checkpoints only. Rust owns policy,
 * persistence and epochs. A failed mutation is reconciled read-only, never replayed. */
export class SettingsSession {
  draft: Preferences = $state(null!);
  private project = $state.raw<QualitySettingsData['current'] | null>(null);
  get projectOwned() {
    return this.project !== null;
  }
  projectRules() {
    return this.project && this.epoch !== null
      ? structuredClone({ ...this.project, epoch: this.epoch })
      : null;
  }
  builtins = $state.raw<QualityProfile[]>([]);
  ready = $state(false);
  saving = $state(false);
  loading = $state(false);
  error = $state('');
  notice = $state('');
  validation = $state('');
  uncertain = $state(false);
  private confirmed = $state.raw<Preferences>(null!);
  private undoValue = $state.raw<Receipt | null>(null);
  private epoch: number | null = null;
  private alive = true;
  private sequence = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending: Promise<boolean> | null = null;
  private failedAttempt: Preferences | null = null;
  private failedBaseline: Preferences | null = null;
  private failedRemember = false;
  private failedId: string | null = null;
  private retryRequired = $state(false);
  private failureCause: unknown;
  // Inline commands dispose their session immediately. They cannot offer
  // the dialog's reconciliation button or claim that a write was rejected.
  actionFailure(message: string) {
    return new DiagnosticError(this.validation || message, this.failureCause);
  }
  get needsRetry() {
    return this.retryRequired && this.dirty && !this.uncertain;
  }
  constructor(
    initial: Preferences,
    private accepted: (value: Preferences, projectOwned: boolean) => void,
    private valid: () => string | null,
    private client = api,
  ) {
    this.draft = copy(initial);
    this.confirmed = copy(initial);
  }
  async load() {
    const sequence = ++this.sequence;
    this.loading = true;
    this.error = '';
    this.failureCause = undefined;
    try {
      const [data, words] = await Promise.all([
        this.client.getQualitySettings(),
        this.client.getLanguageWords(),
      ]);
      if (!this.alive || sequence !== this.sequence) return;
      if (data.current.epoch !== words.epoch)
        throw new Error(interfaceText().t('settings:openingError'));
      this.draft = copy({
        ...this.confirmed,
        quality: data.defaults.profile,
        timing: data.defaults.timing,
        personalWords: words.personal,
      });
      this.confirmed = copy(this.draft);
      this.project = data.projectOwned ? data.current : null;
      this.epoch = data.current.epoch;
      this.builtins = data.builtins;
      this.ready = true;
    } catch (error) {
      if (this.alive) {
        this.failureCause = error;
        this.error = error instanceof Error ? error.message : String(error);
      }
    } finally {
      if (this.alive) this.loading = false;
    }
  }
  get dirty() {
    return identity(this.draft) !== identity(this.confirmed);
  }
  get canUndo() {
    return (
      !!this.undoValue &&
      !this.saving &&
      !this.loading &&
      !this.uncertain &&
      !this.retryRequired
    );
  }
  private clearTimer() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
  async changed() {
    this.clearTimer();
    await tick();
    if (!this.alive || !this.ready || this.uncertain) return;
    // A field handler and the bubbling form event can both resume after tick.
    // Retire the previous continuation's timer before replacing its handle.
    this.clearTimer();
    this.validation =
      this.valid() ??
      shortcutError(this.draft.shortcuts, interfaceText()) ??
      '';
    if (this.validation || !this.dirty || this.retryRequired) return;
    this.error = '';
    this.notice = '';
    if (this.saving) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.retryRequired && !this.uncertain) void this.flush();
    }, SETTINGS_DELAY_MS);
  }
  async flush(retry = false): Promise<boolean> {
    this.clearTimer();
    if (this.pending) {
      if (!(await this.pending)) return false;
    }
    if (!this.alive || !this.ready || this.uncertain) return false;
    await tick();
    this.validation =
      this.valid() ??
      shortcutError(this.draft.shortcuts, interfaceText()) ??
      '';
    if (this.validation) return false;
    if (!this.dirty) return true;
    if (this.retryRequired && !retry) return false;
    return this.save(
      this.confirmed,
      copy(this.draft),
      this.retryRequired ? this.failedRemember : true,
    );
  }
  private save(
    baseline: Preferences,
    value: Preferences,
    remember: boolean,
  ): Promise<boolean> {
    if (!this.alive || this.epoch === null || this.pending)
      return Promise.resolve(false);
    this.saving = true;
    this.error = '';
    this.failureCause = undefined;
    const id = crypto.randomUUID();
    const pending = (async () => {
      await Promise.resolve();
      try {
        if (!this.alive) return false;
        const receipt = await this.client
          .savePreferences(copy(baseline), value, this.epoch!, id)
          .catch((cause: unknown) => {
            throw new DiagnosticError(
              settingsFailureText(cause, interfaceText(), 'save'),
              cause,
            );
          });
        if (!this.alive) return false;
        if (
          !Number.isSafeInteger(receipt?.epoch) ||
          receipt.epoch <= this.epoch! ||
          !receipt.preferences
        )
          throw new Error(interfaceText().t('settings:identityError'));
        this.epoch = receipt.epoch;
        this.draft = carryEdits(value, this.draft, receipt.preferences);
        this.confirmed = copy(receipt.preferences);
        this.retryRequired = false;
        this.undoValue = remember && receipt.previous ? receipt : null;
        this.notice = remember
          ? interfaceText().t('settings:saved')
          : interfaceText().t('settings:undone');
        this.accepted(copy(this.confirmed), this.projectOwned);
        return true;
      } catch (error) {
        if (this.alive) {
          this.failureCause =
            error instanceof DiagnosticError ? error.cause : error;
          this.error = error instanceof Error ? error.message : String(error);
          this.uncertain = true;
          this.retryRequired = true;
          this.failedId = id;
          this.failedBaseline = baseline;
          this.failedAttempt = value;
          this.failedRemember = remember;
          this.clearTimer();
        }
        return false;
      } finally {
        this.pending = null;
        if (this.alive) {
          this.saving = false;
          if (!this.uncertain && this.dirty) void this.changed();
        }
      }
    })();
    this.pending = pending;
    return pending;
  }
  async undo() {
    if (!this.canUndo || !this.undoValue) return;
    this.clearTimer();
    if (!this.undoValue.previous) return;
    const baseline = this.undoValue.preferences;
    const previous = copy(this.undoValue.previous);
    this.draft = copy(previous);
    this.validation = '';
    await this.save(baseline, previous, false);
  }
  async reconcile() {
    if (!this.alive || this.saving || this.loading || !this.uncertain) return;
    this.clearTimer();
    this.loading = true;
    try {
      const saved = await this.client
        .getPreferences()
        .catch((cause: unknown) => {
          throw new Error(settingsFailureText(cause, interfaceText(), 'read'));
        });
      const [data, words] = await Promise.all([
        this.client.getQualitySettings(this.failedId),
        this.client.getLanguageWords(),
      ]);
      if (!this.alive) return;
      if (data.current.epoch !== words.epoch)
        throw new Error(interfaceText().t('settings:refreshError'));
      const current = copy({
        ...saved,
        quality: data.defaults.profile,
        timing: data.defaults.timing,
        personalWords: words.personal,
      });
      const receipt = data.recoveredSave;
      const wasAccepted = !!receipt;
      // Once acknowledged, only edits typed after submission remain pending.
      // A rejected write retains its changed sections against today's disk values.
      this.draft = carryEdits(
        wasAccepted && this.failedAttempt
          ? this.failedAttempt
          : (this.failedBaseline ?? this.confirmed),
        this.draft,
        current,
      );
      if (receipt)
        this.undoValue =
          this.failedRemember && receipt.previous ? receipt : null;
      else if (identity(current) !== identity(this.confirmed))
        this.undoValue = null;
      this.confirmed = current;
      this.retryRequired = this.dirty;
      this.project = data.projectOwned ? data.current : null;
      this.epoch = data.current.epoch;
      this.uncertain = false;
      this.failedAttempt = null;
      this.failedBaseline = null;
      this.failedId = null;
      this.accepted(copy(current), this.projectOwned);
      this.error = '';
      this.notice = this.dirty
        ? interfaceText().t('settings:retained')
        : wasAccepted
          ? interfaceText().t('settings:confirmed')
          : interfaceText().t('settings:matched');
      // Deliberately do not schedule a retry from this read-only recovery.
    } catch (error) {
      if (this.alive)
        this.error = error instanceof Error ? error.message : String(error);
    } finally {
      if (this.alive) this.loading = false;
    }
  }
  dispose() {
    this.alive = false;
    ++this.sequence;
    this.clearTimer();
  }
}
