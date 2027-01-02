import { DiagnosticError, errorMessage } from '../ui/error-message';
import { pluginFailure } from './plugin-failure';
import { interfaceText } from '../i18n/interface.svelte';
import {
  automaticChoices,
  automaticChoicesSave,
  type AutomaticChoice,
  pluginChoices,
  pluginChoicesSave,
  type PluginChoice,
} from '../client';
import { SvelteMap } from 'svelte/reactivity';
import { pluginCaption, type PluginAction } from './plugin-actions';
import type {
  DocumentSnapshot,
  PluginInput,
  PluginReview,
  pluginCancel,
  pluginStart,
  pluginView,
} from '../client';

// Keep in sync with MAX_PACKAGES in src-tauri/src/plugin_choices.rs.
export const maxPackages = 32;

type Setting = {
  key: string;
  type: 'text' | 'number' | 'boolean';
  value: string;
};

function checker(path: string) {
  return {
    path,
    trust: null as PluginChoice['trust'] | null,
    name: '',
    description: '',
    parameters: [] as PluginChoice['parameters'],
    enabled: true,
    shortcuts: {} as Record<string, string>,
    gestures: null as PluginChoice['gestures'],
    settings: [] as Setting[],
    cps: '',
    rs: '',
    filter: '0',
  };
}
export type Checker = ReturnType<typeof checker>;
export function checkerLabel(path: string) {
  return path.split(/[\\/]/).slice(-2).join('/');
}

// Only reviewed VSS entries and explicit automatic grants persist. Other
// manifests and active editor state are local to this window.
export class PluginList {
  feedbackRunning = $state(false);
  // A manifest has no saved trust record until the user grants the exact
  // version returned by an individual, read-only check.
  private reviewed = new SvelteMap<
    Checker,
    { fingerprint: string; name: string }
  >();
  private grants = new SvelteMap<
    string,
    Pick<AutomaticChoice, 'fingerprint' | 'name' | 'suggest' | 'include'> & {
      frozen?: AutomaticChoice;
    }
  >();
  private automaticBaseline: AutomaticChoice[] = [];
  private automaticFailure = $state.raw<{ cause: unknown } | null>(null);
  automaticError = $derived(
    this.automaticFailure
      ? new DiagnosticError(
          interfaceText().t('plugins:automaticLoadFailed'),
          this.automaticFailure.cause,
        )
      : null,
  );
  // Keep filesystem paths and settings out of the frequently compared plan key.
  private automaticGeneration = 0;
  automaticKey = $state('');
  get automatic() {
    return this.grants.get(this.current.path);
  }
  get canApprove() {
    const checker = this.current;
    return (
      !this.automaticFailure &&
      checker.enabled &&
      (checker.trust
        ? checker.trust.entry !== 'general/general_plugin.js'
        : this.reviewed.has(checker))
    );
  }
  setAutomatic(enabled: boolean) {
    const checker = this.current;
    if (!enabled) this.grants.delete(checker.path);
    else {
      const identity = checker.trust
        ? { fingerprint: checker.trust.fingerprint, name: checker.name }
        : this.reviewed.get(checker);
      if (!this.canApprove || !identity) return;
      this.grants.set(checker.path, {
        ...identity,
        suggest: false,
        include: false,
      });
    }
    this.persist();
  }
  setSuggestion(suggest: boolean, include = false) {
    const current = this.automatic;
    if (!current || current.frozen) return;
    this.grants.set(this.current.path, {
      ...current,
      suggest,
      include: suggest && include,
    });
    this.persist();
  }
  private automaticChoices(): AutomaticChoice[] {
    return this.items.flatMap(
      ({ path, trust, enabled, settings, cps, rs, filter }) => {
        const grant = this.grants.get(path);
        if (
          !enabled ||
          !grant ||
          (trust && grant.fingerprint !== trust.fingerprint)
        )
          return [];
        if (grant.frozen) return [grant.frozen];
        const { name, fingerprint, suggest, include } = grant;
        return [
          {
            path,
            name,
            fingerprint,
            trust,
            suggest,
            include,
            settings,
            cps,
            rs,
            filter,
          },
        ];
      },
    );
  }
  // Object identity keeps duplicate pack names and action IDs independent.
  private registrations = new SvelteMap<
    Checker,
    {
      signature: string;
      fingerprint: string;
      source: string;
      general: NonNullable<PluginReview['general']>;
    }
  >();
  register(plugin: Checker, view: PluginReview) {
    if (!plugin.enabled || !view.fingerprint) return;
    if (!plugin.trust) {
      const grant = this.grants.get(plugin.path);
      if (view.general || grant?.fingerprint !== view.fingerprint)
        this.grants.delete(plugin.path);
      else if (grant.frozen) this.grants.set(plugin.path, grant.frozen);
      if (view.general) this.reviewed.delete(plugin);
      else
        this.reviewed.set(plugin, {
          fingerprint: view.fingerprint,
          name: view.name || checkerLabel(plugin.path),
        });
    }
    for (const id of Object.keys(plugin.gestures ?? {}))
      if (
        plugin.trust?.fingerprint !== view.fingerprint ||
        !Object.hasOwn(view.general?.actions ?? {}, id)
      )
        this.useHandler(id);
    for (const [id, handler] of this.localHandlers)
      if (
        handler.plugin === plugin &&
        (handler.fingerprint !== view.fingerprint ||
          !Object.hasOwn(view.general?.actions ?? {}, id))
      )
        this.localHandlers.delete(id);
    if (!view.general) return;
    for (const previous of this.registrations.keys())
      if (!this.items.includes(previous)) this.forgetActions(previous);
    this.registrations.set(plugin, {
      signature: this.registrationKey(plugin),
      fingerprint: view.fingerprint,
      source: view.name || checkerLabel(plugin.path),
      general: view.general,
    });
  }
  // Manifest choices remain local to the checked package instance. Imported
  // gestures live beside their exact trust record. Restore only that gesture,
  // never a shortcut or a command palette entry. The worker recaptures source
  // and verifies callback registration on use, without running JS at startup.
  private localHandlers = new SvelteMap<string, PluginAction>();
  gestureActions = $derived.by(() => {
    const choices = [...this.actions];
    for (const [index, plugin] of this.items.entries()) {
      if (!plugin.enabled || !plugin.trust) continue;
      for (const id of Object.keys(plugin.gestures ?? {})) {
        if (
          choices.some((action) => action.plugin === plugin && action.id === id)
        )
          continue;
        choices.push({
          id,
          label: pluginCaption(id, id, interfaceText()),
          plugin,
          fingerprint: plugin.trust.fingerprint,
          source: index + 1 + '. ' + (plugin.name || checkerLabel(plugin.path)),
          key: '',
          suggestion: '',
        });
      }
    }
    return choices;
  });
  private assigned = $derived.by(() =>
    this.gestureActions.flatMap((action) => {
      const { plugin, id, fingerprint } = action;
      const mode = plugin.gestures?.[id];
      if (mode && plugin.trust?.fingerprint === fingerprint)
        return [{ ...action, gesture: mode }];
      const local = this.localHandlers.get(id);
      return local?.plugin === plugin && local.fingerprint === fingerprint
        ? [action]
        : [];
    }),
  );
  handler(id: string) {
    return this.assigned.find((action) => action.id === id);
  }
  handlerLabel(id: string) {
    const action = this.handler(id);
    return (
      action &&
      interfaceText().t(
        action.gesture === 'direct'
          ? 'plugins:directHandler'
          : 'plugins:previewHandler',
        { source: action.source },
      )
    );
  }
  available(action: PluginAction) {
    return this.actions.includes(action) || this.handler(action.id) === action;
  }
  useHandler(id: string, command?: PluginAction, direct = false) {
    if (
      command &&
      (command.id !== id || !this.gestureActions.includes(command))
    )
      return;
    if (
      direct &&
      (!command?.plugin.trust ||
        !['OnRangeStartDblClick', 'OnRangeStopDblClick'].includes(id))
    )
      return;
    this.localHandlers.delete(id);
    for (const plugin of this.items) {
      if (plugin.gestures?.[id]) {
        delete plugin.gestures[id];
        if (!Object.keys(plugin.gestures).length) plugin.gestures = null;
      }
    }
    if (!command) return;
    const plugin = command.plugin;
    if (!plugin.trust) this.localHandlers.set(id, command);
    else if (command.fingerprint === plugin.trust.fingerprint)
      plugin.gestures = {
        ...plugin.gestures,
        [id]: direct ? 'direct' : 'preview',
      };
  }
  forgetActions(plugin: Checker) {
    this.reviewed.delete(plugin);
    if (this.items.includes(plugin)) this.grants.delete(plugin.path);
    for (const [id, handler] of this.localHandlers)
      if (handler.plugin === plugin) this.localHandlers.delete(id);
    plugin.gestures = null;
    this.registrations.delete(plugin);
  }
  // Discovery cannot grant permission. Retire offers based on older code.
  // Existing automatic grants remain pinned and can still be disabled.
  checkedIdentity(plugin: Checker, fingerprint: string | null) {
    const grant = this.grants.get(plugin.path);
    if (
      !plugin.trust &&
      grant &&
      !grant.frozen &&
      grant.fingerprint !== fingerprint
    ) {
      // Keep saving the approved version's exact settings, even if a save
      // is pending or the user edits overrides for the replacement.
      const saved = this.automaticChoices().find(
        (item) => item.path === plugin.path,
      );
      if (saved)
        this.grants.set(plugin.path, {
          ...grant,
          frozen: $state.snapshot(saved),
        });
    }
    if (this.reviewed.get(plugin)?.fingerprint !== fingerprint)
      this.reviewed.delete(plugin);
    if (this.registrations.get(plugin)?.fingerprint !== fingerprint)
      this.registrations.delete(plugin);
  }
  rechecking(plugin: Checker) {
    this.registrations.delete(plugin);
  }
  private registrationKey(plugin: Checker) {
    const { path, trust, enabled, settings, cps, rs, filter } = plugin;
    return JSON.stringify({ path, trust, enabled, settings, cps, rs, filter });
  }
  actions = $derived.by(() =>
    this.items.flatMap((plugin, index): PluginAction[] => {
      const registration = this.registrations.get(plugin);
      if (
        !plugin.enabled ||
        !registration ||
        registration.signature !== this.registrationKey(plugin)
      )
        return [];
      const { general, fingerprint, source } = registration;
      return Object.entries(general.actions).map(([id, label]) => ({
        id,
        label: pluginCaption(id, label, interfaceText()),
        originalLabel: general.originalActions?.[id] ?? label,
        plugin,
        fingerprint,
        source: index + 1 + '. ' + source,
        suggestion: general.suggestions[id] ?? '',
        key: Object.hasOwn(plugin.shortcuts, id) ? plugin.shortcuts[id]! : '',
      }));
    }),
  );

  items = $state([checker('')]);
  signature = $derived(JSON.stringify(this.items));
  active = $state(0);
  get current() {
    return this.items[this.active]!;
  }
  get full() {
    return this.items.length >= maxPackages;
  }

  loading = $state(false);
  // Startup can load choices before the interface language is known.
  private storageFailure = $state.raw<{
    key: 'makeRoom' | 'loadFailed' | 'notSaved';
    cause?: unknown;
  } | null>(null);
  storageError = $derived(
    this.storageFailure
      ? new DiagnosticError(
          interfaceText().t(this.storageFailure.key, { ns: 'plugins' }),
          this.storageFailure.cause,
        )
      : null,
  );
  private baseline: PluginChoice[] | null = null;
  private writing = $state.raw<Promise<void> | null>(null);
  get saving() {
    return this.writing !== null;
  }

  async reload() {
    if (this.loading) return;
    this.loading = true;
    try {
      await this.writing;
      const saved = await pluginChoices();
      // A malformed grants file must not disable the existing VSS manager.
      let automatic: AutomaticChoice[] = [];
      try {
        automatic = await automaticChoices();
        this.automaticFailure = null;
      } catch (cause) {
        this.automaticFailure = { cause };
      }
      const restored = automatic
        .filter((a) => !a.trust && !saved.some((c) => c.path === a.path))
        .map(({ path, name, settings, cps, rs, filter }) => ({
          ...checker(path),
          name,
          settings,
          cps,
          rs,
          filter,
        }));
      const local = this.items.filter(
        (item) =>
          item.path &&
          !item.trust &&
          ![...saved, ...restored].some((c) => c.path === item.path),
      );
      if (saved.length + restored.length + local.length > maxPackages) {
        this.storageFailure = { key: 'makeRoom' };
        return;
      }
      this.baseline = structuredClone(saved);
      if (JSON.stringify(this.automaticBaseline) !== JSON.stringify(automatic))
        this.automaticKey = String(++this.automaticGeneration);
      this.automaticBaseline = structuredClone(automatic);
      this.reviewed.clear();
      this.grants.clear();
      this.items =
        saved.length || restored.length || local.length
          ? [...saved, ...restored, ...local]
          : [checker('')];
      for (const choice of automatic) {
        const item = this.items.find((c) => c.path === choice.path);
        if (
          !item?.enabled ||
          item.trust?.fingerprint !== choice.trust?.fingerprint
        )
          continue;
        this.grants.set(item.path, choice);
        if (!item.trust) this.reviewed.set(item, choice);
      }
      this.active = 0;
      this.storageFailure = null;
    } catch (e) {
      this.storageFailure = { key: 'loadFailed', cause: e };
    } finally {
      this.loading = false;
    }
  }

  private choices() {
    // Whitelist preference fields. Runtime state such as live subscriptions
    // and registrations must never become part of a saved trust decision.
    return this.items.flatMap(
      ({
        path,
        trust,
        name,
        description,
        parameters,
        enabled,
        settings,
        cps,
        rs,
        filter,
        shortcuts,
        gestures,
      }) =>
        trust
          ? [
              {
                trust,
                path,
                name,
                description,
                parameters,
                enabled,
                settings,
                cps,
                rs,
                filter,
                shortcuts,
                gestures,
              },
            ]
          : [],
    );
  }

  persist() {
    if (this.loading || this.storageError || !this.baseline) return;
    const next = $state.snapshot(this.choices());
    const automatic = $state.snapshot(this.automaticChoices());
    const changed = JSON.stringify(next) !== JSON.stringify(this.baseline);
    const key = JSON.stringify(automatic);
    const automaticChanged =
      !this.automaticFailure && key !== JSON.stringify(this.automaticBaseline);
    if (this.writing || (!changed && !automaticChanged)) return;
    this.writing = (
      changed ? pluginChoicesSave(this.baseline, next) : Promise.resolve()
    )
      .then(async () => {
        this.baseline = next;
        if (automaticChanged) {
          await automaticChoicesSave(this.automaticBaseline, automatic);
          this.automaticBaseline = automatic;
          this.automaticKey = String(++this.automaticGeneration);
        }
      })
      .catch((e) => {
        this.storageFailure = { key: 'notSaved', cause: e };
      })
      .finally(() => {
        this.writing = null;
        this.persist();
      });
  }
  async saved() {
    this.persist();
    while (this.writing) await this.writing;
    if (this.storageError) throw this.storageError;
    if (this.loading) throw new Error(interfaceText().t('plugins:waitForLoad'));
  }

  forget(root: string) {
    for (const item of this.items)
      if (item.trust?.root === root) this.grants.delete(item.path);
    this.items = this.items.filter((item) => item.trust?.root !== root);
    if (!this.items.length) this.items.push(checker(''));
    this.active = 0;
    this.persist();
  }
  retainedPackages(previous?: string) {
    return this.items.filter(
      (item) => item.path && (!previous || item.trust?.root !== previous),
    );
  }
  importFolder(entries: PluginChoice[], previous?: string) {
    const other = this.retainedPackages(previous);
    if (entries.length + other.length > maxPackages)
      throw new Error(
        interfaceText().t('plugins:maximum', { limit: maxPackages }),
      );
    if (entries.some((entry) => other.some((item) => item.path === entry.path)))
      throw new Error(interfaceText().t('plugins:duplicate'));
    // Refresh in place. Leave other packs and native manifests in their
    // original slots, even if a folder scan reports a different order.
    const incoming = [...entries];
    const next: Checker[] = [];
    let focus = -1;
    for (const old of this.items) {
      if (!old.path) continue;
      if (!previous || !old.trust || old.trust.root !== previous) {
        next.push(old);
        continue;
      }
      const index = incoming.findIndex(
        (entry) => entry.trust.entry === old.trust?.entry,
      );
      if (
        index < 0 ||
        incoming[index]!.path !== old.path ||
        incoming[index]!.trust.fingerprint !== old.trust.fingerprint
      )
        this.grants.delete(old.path);
      if (index < 0) continue;
      if (focus < 0 || this.current === old) focus = next.length;
      next.push({
        ...incoming[index]!,
        enabled: old.enabled,
        settings: old.settings,
        cps: old.cps,
        rs: old.rs,
        filter: old.filter,
        shortcuts: old.shortcuts,
        gestures:
          incoming[index]!.path === old.path &&
          incoming[index]!.trust.root === old.trust.root &&
          incoming[index]!.trust.fingerprint === old.trust.fingerprint
            ? old.gestures
            : null,
      });
      incoming.splice(index, 1);
    }
    this.active = focus < 0 ? next.length : focus;
    this.items = [...next, ...incoming];
  }

  choose(path: string, append: boolean) {
    const existing = this.items.findIndex((item) => item.path === path);
    if (existing >= 0) this.active = existing;
    // Options entered before the first file picker belong to that package.
    // Replacing a named package still starts with clean settings.
    else if (!this.current.path) this.current.path = path;
    else if (!append) {
      this.forgetActions(this.current);
      this.items[this.active] = checker(path);
    } else if (!this.full) this.active = this.items.push(checker(path)) - 1;
  }
  earlier(index: number) {
    if (index <= 0) return;
    const active = this.current;
    const [item] = this.items.splice(index, 1);
    this.items.splice(index - 1, 0, item!);
    this.active = this.items.indexOf(active);
  }
  remove(index: number) {
    this.forgetActions(this.items[index]!);
    this.items.splice(index, 1);
    if (!this.items.length) this.items.push(checker(''));
    if (this.active > index || this.active === this.items.length) this.active--;
  }
}

type Api = {
  pluginStart: typeof pluginStart;
  pluginView: typeof pluginView;
  pluginCancel: typeof pluginCancel;
};
type Request = {
  number: number;
  path: string;
  input: PluginInput | DiagnosticError;
  changed: () => void;
};
type Report = Pick<
  PluginReview,
  | 'path'
  | 'name'
  | 'error'
  | 'findingsTotal'
  | 'settings'
  | 'approximateTextWidth'
> & { number: number; sceneCoverage?: PluginReview['sceneCoverage'] };
type Finding = PluginReview['findings'][number] & { checker: number };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Rust retains one proposal at a time. Drain only the findings before the
// next admission, yielding between bounded pages even with very fast IPC.
export class PluginBatch {
  running = $state(false);
  cancelled = $state(false);
  progress = $state('');
  reports = $state.raw<Report[]>([]);
  findings = $state.raw<Finding[]>([]);
  truncated = $state(false);
  error = $state('');
  errorDetail = $state('');
  private fail(error: unknown) {
    this.error = [this.progress, errorMessage(error)]
      .filter(Boolean)
      .join(' · ');
    this.errorDetail = error instanceof DiagnosticError ? error.detail : '';
  }
  private id: number | null = null;
  private cancellation: Promise<void> | null = null;
  constructor(
    private api: Api,
    readonly current: () => boolean,
  ) {}

  cancel() {
    this.cancelled = true;
    if (this.id !== null && !this.cancellation)
      this.cancellation = this.stop(this.id).catch((e) => {
        this.fail(e);
      });
  }
  private async stop(id: number) {
    await this.api.pluginCancel(id);
    // Admission stays closed while Rust is reaping the previous helper.
    while (
      this.running &&
      this.current() &&
      (await this.api.pluginView(id, 0, 0, 1)).phase === 'cancelling'
    ) {
      await pause(80);
    }
  }
  private checking() {
    if (!this.current())
      throw new Error(interfaceText().t('plugins:inputsChanged'));
    return !this.cancelled;
  }
  async run(session: number, document: DocumentSnapshot, requests: Request[]) {
    const t = interfaceText().getFixedT(null, 'plugins');
    this.running = true;
    const findings: Finding[] = [];
    let remaining = 4 * 1024 * 1024;
    try {
      for (const [
        index,
        { number, path, input, changed },
      ] of requests.entries()) {
        this.progress = t('checking', {
          current: index + 1,
          total: requests.length,
          checker: checkerLabel(path),
        });
        await pause(0);
        if (!this.checking()) return;
        if (input instanceof DiagnosticError) {
          // No admission. Keep the last actual job as the predecessor.
          this.reports = [
            ...this.reports,
            {
              number,
              path,
              name: null,
              error: input.message,
              findingsTotal: 0,
              settings: {},
              approximateTextWidth: false,
            },
          ];
          continue;
        }
        const previousCheck = this.id;
        this.id = null;
        this.id = await this.api.pluginStart(session, document, path, {
          ...input,
          previousCheck,
        });
        if (!this.checking()) {
          this.cancel(); // Cancel even when the job ID arrived after dismissal.
          return;
        }
        let offset = 0;
        while (this.checking()) {
          const view = await this.api.pluginView(this.id, offset, 0, 200);
          if (!this.checking()) return;
          if (view.phase === 'preparing') {
            await pause(80);
            continue;
          }
          if (view.phase !== 'reviewing' && view.phase !== 'failed')
            throw new Error(
              pluginFailure(view) ||
                t('checkerStopped', { phase: t(`phase_${view.phase}`) }),
            );
          for (const finding of view.findings) {
            remaining -= finding.message.length;
            if (findings.length >= 50000 || remaining < 0) {
              this.truncated = true;
              break;
            }
            findings.push({ ...finding, checker: index });
          }
          offset += view.findings.length;
          if (this.truncated || offset >= view.findingsTotal) {
            if (view.problem?.kind === 'packageChanged') changed();
            const { name, findingsTotal, settings, sceneCoverage } = view;
            const error =
              view.phase === 'failed'
                ? pluginFailure(view) || t('checkerFailed')
                : null;
            this.reports = [
              ...this.reports,
              {
                number,
                path,
                name,
                findingsTotal,
                settings,
                sceneCoverage,
                approximateTextWidth: view.approximateTextWidth,
                error,
              },
            ];
            break;
          }
          if (!view.findings.length) throw new Error(t('missingPage'));
          if (offset % 1000 === 0) await pause(0);
        }
      }
      if (this.checking()) this.findings = findings;
    } catch (e) {
      this.fail(e);
      this.cancel();
    } finally {
      if (this.cancellation) await this.cancellation;
      this.running = false;
    }
  }
}
