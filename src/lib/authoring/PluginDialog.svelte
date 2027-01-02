<script lang="ts">
  import { DiagnosticError } from '../ui/error-message';
  import { interfaceText } from '../i18n/interface.svelte';
  import { chooseFile, pluginInspect, type PluginChoice } from '../client';
  import { pluginCaption } from './plugin-actions';
  import type { PluginTrigger } from './plugin-trigger';
  import CheckerResults from './CheckerResults.svelte';
  import { PluginList, checkerLabel, maxPackages } from './plugin-batch.svelte';
  import OlderSceneScan from '../timeline/OlderSceneScan.svelte';
  import PluginPages from './PluginPages.svelte';
  import { LiveFeedback } from './live-feedback.svelte';
  import { getContext, onMount, untrack } from 'svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import type { MediaSession } from '../media/media-session.svelte';
  import { PluginSession } from './plugin-session.svelte';
  import { formatTime } from '../timeline/timeline';
  const t = $derived(interfaceText().getFixedT(null, 'plugins'));
  let {
    list = new PluginList(),
    preview = null,
    oncue,
    subtitles,
    media,
    context,
    onclose,
    onaccepted,
  }: {
    list?: PluginList;
    preview?: PluginTrigger | null;
    oncue: (id: number) => void;
    subtitles: DocumentSession;
    media: Pick<MediaSession, 'status' | 'pausedCursorMs'>;
    context: () => string;
    onclose: () => void;
    onaccepted: () => void;
  } = $props();
  const session = untrack(
    () =>
      new PluginSession(
        subtitles,
        () => ({
          session: media.status.session,
          quality: context(),
          cursorMs: media.pausedCursorMs,
        }),
        undefined,
        list,
      ),
  );
  const feedback = getContext<LiveFeedback | undefined>(LiveFeedback);

  const gestures = $derived([
    { id: 'OnSplitSubtitle', label: t('splitGesture') },
    {
      id: 'OnRangeStartDblClick',
      label: t('startGesture'),
      direct: t('directStart'),
    },
    {
      id: 'OnRangeStopDblClick',
      label: t('endGesture'),
      direct: t('directEnd'),
    },
  ]);
  const available = $derived(
    gestures.filter(({ id }) =>
      list.gestureActions.some((item) => item.id === id),
    ),
  );
  const multi = $derived(list.items.length > 1);
  const enabled = $derived(list.items.filter((item) => item.enabled).length);
  const view = $derived(session.view);
  const general = $derived(
    view?.general && session.current ? view.general : null,
  );
  // Keep the focused checkbox mounted when re-enabling a sole manifest.
  let toggled = $state<string>();
  let picked = $state('');
  let runControls = $state<HTMLDivElement>();
  let reviewSpace = $state(0);
  function keepRunPosition() {
    if (!runControls) return;
    // A shorter result can clamp scrollTop. Keep the visible space below
    // the controls scrollable while the previous review is replaced.
    reviewSpace = Math.max(
      0,
      dialog.getBoundingClientRect().bottom -
        runControls.getBoundingClientRect().bottom,
    );
  }
  // The old review is retired during a preview. Keep its picker mounted
  // and disabled until the replacement arrives, without exposing stale results.
  let previewChoices = $state.raw<Record<string, string>>();
  const choicesForPicker = $derived(
    general?.actions ??
      (session.action && (session.pending || session.running)
        ? previewChoices
        : undefined),
  );
  // A General manifest remains ineligible for automatic checks while its
  // review is replaced. Use the picker's lifetime to keep Run controls still.
  const showAutomatic = $derived(
    session.path &&
      !list.automaticError &&
      list.current.trust?.entry !== 'general/general_plugin.js' &&
      !choicesForPicker,
  );
  let dialog: HTMLDialogElement;
  let headerHeight = $state(0);
  let folder = $state<Awaited<ReturnType<typeof pluginInspect>> | null>(null);
  let previous = $state<string>();
  let checked = $state<PluginChoice[]>([]);
  let useWindows1252 = $state(false);
  const utf8Only = $derived(
    folder?.windows1252.length && !useWindows1252 ? folder.utf8Only : null,
  );
  const selected = $derived.by(() => {
    if (!utf8Only) return checked;
    return checked.flatMap((item) => {
      const fingerprint = utf8Only?.[item.trust.entry];
      return fingerprint
        ? [{ ...item, trust: { ...item.trust, fingerprint } }]
        : [];
    });
  });
  const root = $derived(list.current.trust?.root);
  async function inspect(mode: 'import' | 'refresh' | 'move') {
    session.pending = session.choosing = true;
    session.error = '';
    try {
      previous = mode === 'import' ? undefined : root;
      const path =
        mode === 'refresh' ? root : await chooseFile('pluginFolder', previous);
      if (!path) return;
      folder = await pluginInspect(path);
      // The digest covers every path and the approved decoding mode.
      useWindows1252 =
        mode === 'refresh' &&
        folder.windows1252.length > 0 &&
        folder.entries.some(({ trust }) =>
          list.items.some(
            ({ trust: saved }) =>
              saved?.root === trust.root &&
              saved.entry === trust.entry &&
              saved.fingerprint === trust.fingerprint,
          ),
        );
      checked = folder.entries.filter(
        (entry) =>
          !previous ||
          list.items.some(
            (p) =>
              p.trust?.root === previous &&
              p.trust?.entry === entry.trust.entry,
          ),
      );
    } catch (e) {
      session.report(e);
    } finally {
      session.pending = session.choosing = false;
    }
  }
  async function approve() {
    session.pending = true;
    session.error = '';
    try {
      list.importFolder(selected, previous);
      folder = null;
      await list.saved();
    } catch (e) {
      session.report(e);
    } finally {
      session.pending = false;
    }
  }
  function override(key: string, value: string) {
    // Never use eval to interpret an initializer. Restrict overrides to
    // unescaped single-quoted strings or JSON scalar literals.
    try {
      const decoded: unknown = /^'[^'\\]*'$/.test(value)
        ? value.slice(1, -1)
        : JSON.parse(value);
      if (!['string', 'number', 'boolean'].includes(typeof decoded))
        throw new Error();
      const type =
        typeof decoded === 'boolean'
          ? 'boolean'
          : typeof decoded === 'number'
            ? 'number'
            : 'text';
      session.settings.push({ key, type, value: String(decoded) });
    } catch {
      session.error = t('defaultError');
    }
  }
  // A superseded live check may still be releasing the single helper slot.
  const staleTrigger = $derived(t('staleTrigger'));
  let previewStarted = false;
  $effect(() => {
    if (!preview || previewStarted || list.feedbackRunning) return;
    previewStarted = true;
    const request = preview;
    untrack(() => {
      if (!request.current()) session.error = staleTrigger;
      else if (!subtitles.dirty) void session.preview(request.action);
    });
  });
  onMount(() => {
    dialog.showModal();
    const timer = setInterval(() => void session.poll(), 400);
    return () => {
      clearInterval(timer);
      session.dispose();
    };
  });
  async function accept() {
    if (await session.accept()) onaccepted();
  }
</script>

<dialog
  bind:this={dialog}
  class={{ multi, compact: !!preview }}
  style:--header-height={headerHeight + 'px'}
  aria-labelledby="plugin-title"
  oncancel={(e) => {
    e.preventDefault();
    if (session.canClose) onclose();
  }}
>
  <header bind:offsetHeight={headerHeight}>
    {#if preview}
      <h2 id="plugin-title" title={preview.action.label}>
        {t('preview', { action: preview.action.label })}
      </h2>
      <div class="actions">
        <button disabled={!session.canClose} onclick={onclose}>
          {t('cancel')}
        </button>
        <button
          data-variant="primary"
          disabled={!session.canAccept}
          onclick={() => void accept()}
        >
          {t('applyAll')}
        </button>
      </div>
    {:else}
      <h2 id="plugin-title">{t('title')}</h2>
      <button disabled={!session.canClose} onclick={onclose}>
        {t('close')}
      </button>
    {/if}
  </header>
  {#if list.storageError}
    <p role="alert" title={list.storageError.detail || undefined}>
      {list.storageError.message}
    </p>
  {/if}
  {#if list.automaticError}
    <p role="alert" title={list.automaticError.detail || undefined}>
      {list.automaticError.message}
    </p>
  {/if}
  {#if preview}
    <p class="note source" title={preview.action.plugin.path}>
      {preview.action.source} · {preview.action.plugin.path}
    </p>
    {#if list.handler(preview.action.id) === preview.action}
      <button
        disabled={!session.canClose}
        onclick={async () => {
          list.useHandler(preview.action.id);
          try {
            await list.saved();
            onclose();
          } catch (e) {
            session.report(e);
          }
        }}
      >
        {t('restoreGesture')}
      </button>
    {/if}
    {#if subtitles.dirty && !session.applyingDraft && !preview.current() && !session.error}
      <p role="alert">{staleTrigger}</p>
    {:else if subtitles.dirty && preview.current()}
      <p>
        {t('draftPreviewHint')}
      </p>
      <button
        disabled={!session.canStart}
        onclick={async () => {
          const request = preview;
          if (!request.current()) {
            session.error = staleTrigger;
            return;
          }
          if (!(await session.applyDraft())) return;
          if (!request.current(true)) session.error = staleTrigger;
          else await session.preview(request.action);
        }}
      >
        {t('draftPreview')}
      </button>
    {/if}
  {:else}
    {#if folder}
      {const slots = $derived(
        maxPackages - list.retainedPackages(previous).length,
      )}
      <section class="review">
        <h3>{t('reviewFolder')}</h3>
        <p>{folder.entries[0]?.trust.root}</p>
        <p>{t('trustNotice')}</p>
        <p>
          {t('keepEntries')}
          {#if previous}{t('replaceFolder')}{/if}
        </p>
        {#if folder.windows1252.length}
          <p>{t('encodingNotice')}</p>
          <label>
            <input type="checkbox" bind:checked={useWindows1252} />
            {t('readLegacy', { files: folder.windows1252.join(', ') })}
          </label>
        {/if}
        {#if folder.unavailable.length}
          <p role="alert">
            {t(folder.oversized ? 'tooLarge' : 'unsupported', {
              files: folder.unavailable.join(', '),
            })}
          </p>
        {/if}
        <div class="entries">
          {#each folder.entries as entry (entry.path)}
            {#if !utf8Only || utf8Only[entry.trust.entry]}
              <label>
                <input
                  type="checkbox"
                  bind:group={checked}
                  value={entry}
                />{entry.trust.entry === 'general/general_plugin.js'
                  ? t('generalEntry', { file: entry.trust.entry })
                  : entry.trust.entry}
              </label>
            {/if}
          {/each}
        </div>
        {#if folder.dependencies.length}
          <details>
            <summary>
              {t('shared', { total: folder.dependencies.length })}
            </summary>
            <p>{folder.dependencies.join(', ')}</p>
          </details>
        {/if}
        <div class="approval">
          <p role="status" class="capacity">
            {t('capacity', {
              selected: selected.length,
              slots,
              limit: maxPackages,
            })}
            {#if folder.entries.length > slots}
              <span class={['excess', { reserved: selected.length <= slots }]}>
                {t('overLimit', {
                  count: Math.max(1, selected.length - slots),
                })}
              </span>
            {/if}
          </p>
          {#if session.error}<p role="alert">{session.error}</p>{/if}
          <div class="actions">
            <button
              data-variant="primary"
              disabled={!selected.length ||
                selected.length > slots ||
                session.pending}
              onclick={() => void approve()}
            >
              {t('trustImport')}
            </button>
            <button
              onclick={() => {
                folder = null;
                session.error = '';
              }}
            >
              {t('cancelImport')}
            </button>
          </div>
        </div>
      </section>
    {/if}
    <p>{t('intro')}</p>
    <div class="actions">
      <button
        disabled={!session.canStart}
        onclick={() => void inspect('import')}
      >
        {t('importFolder')}
      </button>
      {#if !multi && !root}
        <button
          disabled={!session.canStart}
          onclick={() => void session.pick()}
        >
          {t('choose')}
        </button>
      {/if}
      {#if session.path}
        <button
          disabled={!session.canStart || list.full}
          onclick={() => void session.pick(true)}
        >
          {t('add')}
        </button>
      {/if}
      <span class="plugin-path" aria-label={t('path')} title={session.path}>
        {session.path || t('pickManifest')}
      </span>
    </div>
    {#if session.path && !root}
      {const info = $derived(session.inspection)}
      <div class="manifest">
        <button
          aria-disabled={!session.canStart}
          onclick={() => void session.inspectManifest()}
        >
          {t('inspectPackage')}
        </button>
        {#if info instanceof DiagnosticError}
          <span title={info.detail}>
            <span role="alert">{info.message}</span>
          </span>
        {:else if info}
          <p role="status">{t('localPackage')}</p>
          <dl>
            <dt>{t('packageName')}</dt>
            <dd><bdi>{info.name}</bdi> · {info.id} · {info.api}</dd>
            <dt>{t('editorialLanguages')}</dt>
            <dd>{info.editorialLanguages.join(', ') || t('notDeclared')}</dd>
            <dt>{t('requirements')}</dt>
            <dd>{info.requires.join(', ') || t('notDeclared')}</dd>
            <dt>{t('fingerprint')}</dt>
            <dd>{info.fingerprint}</dd>
          </dl>
          {#if Object.keys(info.settings).length}
            <details>
              <summary>{t('manifestSettings')}</summary>
              <dl>
                {#each Object.entries(info.settings) as [key, value] (key)}
                  <dt>{key}</dt>
                  <dd><bdi>{value}</bdi></dd>
                {/each}
              </dl>
            </details>
          {/if}
        {/if}
      </div>
    {/if}
    {#if root || list.storageError || list.automatic || list.automaticError}
      <div class="actions">
        {#if root}
          <button
            disabled={!session.canStart}
            onclick={() => void inspect('refresh')}
          >
            {t('refresh')}
          </button>
          <button
            disabled={!session.canStart}
            onclick={() => void inspect('move')}
          >
            {t('relocate')}
          </button>
          <button
            disabled={!session.canStart}
            onclick={() => root && list.forget(root)}
          >
            {t('forget')}
          </button>
        {/if}
        <button disabled={!session.canStart} onclick={() => void list.reload()}>
          {t('reload')}
        </button>
      </div>
    {/if}
    {#if subtitles.dirty}
      <section aria-label={t('draftTitle')}>
        <p>{t('draftHint')}</p>
        <div class="actions">
          <button
            disabled={!session.canStart}
            onclick={() => void session.applyDraft()}
          >
            {t('applyDraft')}
          </button>
          <button
            disabled={!session.canStart}
            onclick={() => subtitles.revert()}
          >
            {t('discardDraft')}
          </button>
        </div>
      </section>
    {/if}
    {#if available.length}
      <details class="handlers">
        <summary>
          {t('gestures', {
            total: available.filter(({ id }) => list.handler(id)).length,
          })}
        </summary>
        <p class="note">{t('gestureHint')}</p>
        {#each available as gesture (gesture.id)}
          {const handler = $derived(list.handler(gesture.id))}
          {const choices = $derived(
            list.gestureActions.filter((action) => action.id === gesture.id),
          )}
          <div class="gesture">
            <label>
              <span>{gesture.label}</span>
              <select
                disabled={!session.canStart}
                title={handler?.plugin.path}
                value={choices.findIndex(
                  (item) => item.plugin === handler?.plugin,
                )}
                onchange={(event) =>
                  list.useHandler(
                    gesture.id,
                    choices[Number(event.currentTarget.value)],
                  )}
              >
                <option value={-1}>VSF</option>
                {#each choices as item, i (item)}
                  <option value={i} title={item.plugin.path}>
                    {item.source}{choices.length > 1
                      ? ' · ' + (item.plugin.trust?.root ?? item.plugin.path)
                      : ''}
                  </option>
                {/each}
              </select>
            </label>
            {#if gesture.direct && choices.some((item) => item.plugin.trust)}
              <label
                class={['direct', { reserved: !handler?.plugin.trust }]}
                title={handler?.plugin.path}
              >
                <input
                  type="checkbox"
                  disabled={!handler?.plugin.trust || !session.canStart}
                  aria-label={gesture.direct}
                  checked={handler?.gesture === 'direct'}
                  onchange={(event) =>
                    list.useHandler(
                      gesture.id,
                      choices.find((item) => item.plugin === handler?.plugin),
                      event.currentTarget.checked,
                    )}
                />
                {t('direct')}
              </label>
            {/if}
          </div>
        {/each}
        {#if available.some(({ id }) => id !== 'OnSplitSubtitle' && list.handler(id)?.plugin.trust)}
          <p class="note">{t('directHint')}</p>
        {/if}
      </details>
    {/if}
    <div class="options">
      {#if multi || root || !list.current.enabled || toggled === session.path}
        <fieldset disabled={!session.canStart}>
          <legend>{t('checkers', { total: enabled })}</legend>
          <div class="checkers">
            {#each list.items as item, index (item.path)}
              <div class="checker">
                <input
                  type="checkbox"
                  aria-label={t('enableChecker', { path: item.path })}
                  onchange={() => {
                    toggled = item.path;
                    list.forgetActions(item);
                  }}
                  bind:checked={item.enabled}
                />
                <button
                  aria-pressed={index === list.active}
                  title={item.path}
                  onclick={() => (list.active = index)}
                >
                  {index + 1}. {item.name || checkerLabel(item.path)}
                </button>
                <button
                  data-variant="quiet"
                  disabled={!index}
                  aria-label={t('moveChecker', { path: item.path })}
                  onclick={() => list.earlier(index)}
                >
                  {t('moveUp')}
                </button>
                <button
                  data-variant="quiet"
                  aria-label={t('removeChecker', { path: item.path })}
                  onclick={() => list.remove(index)}
                >
                  {t('remove')}
                </button>
              </div>
            {/each}
          </div>
          <p class="note">
            {t('checkerHint')}
          </p>
        </fieldset>
      {/if}
      <fieldset disabled={!session.canStart}>
        <legend>{t('runOptions')}</legend>
        {#if showAutomatic}
          <div class="automatic">
            <label>
              <input
                type="checkbox"
                disabled={!list.automatic && !list.canApprove}
                checked={!!list.automatic}
                onchange={(event) =>
                  list.setAutomatic(event.currentTarget.checked)}
              />{t('automatic')}
            </label>
            {#if list.automatic?.frozen}
              <p role="status">{t('previousGrant')}</p>
            {:else if list.automatic}
              <label>
                <input
                  type="checkbox"
                  checked={list.automatic.suggest}
                  onchange={(event) =>
                    list.setSuggestion(event.currentTarget.checked)}
                />{t('suggest')}
              </label>
              <label>
                <input
                  type="checkbox"
                  disabled={!list.automatic.suggest}
                  checked={list.automatic.include}
                  onchange={(event) =>
                    list.setSuggestion(true, event.currentTarget.checked)}
                />{t('include')}
              </label>
            {/if}
            <p class="note">
              {t(
                !list.canApprove && list.current.enabled
                  ? 'checkFirst'
                  : 'automaticHint',
              )}
            </p>
          </div>
        {/if}
        {#if root}
          <p class="note">{list.current.description} {t('estimates')}</p>
        {/if}
        <div class="scope">
          <label>
            {t('scope')}
            <select bind:value={session.scope}>
              <option value="all">{t('allCues')}</option>
              <option value="selected">
                {t('selectedCues', {
                  total: subtitles.selectedIds.size,
                })}
              </option>
            </select>
          </label>
          <label>
            <input type="checkbox" bind:checked={session.includeCursor} />{t(
              'provideCursor',
            )}
          </label>
        </div>
        <p class="note cursor">
          {#if session.includeCursor && media.pausedCursorMs !== null}
            {t('cursor', { position: formatTime(media.pausedCursorMs) })}
          {:else}
            {t('noCursor')}
          {/if}
        </p>
        <p class="note">{t('cursorHint')}</p>
        <details>
          <summary>{t('preferences')}</summary>
          {#if list.current.parameters.length}
            <p class="note">
              {t('defaults')}
            </p>
            {#each list.current.parameters as [key, value, unit], index (index)}
              {const i = $derived(
                session.settings.findIndex((s) => s.key === key),
              )}
              <div class="parameter">
                <span>{key} · {value} {unit}</span>
                <button
                  data-alternate={i < 0 ? t('reset') : t('override')}
                  onclick={() => {
                    if (i < 0) override(key, value);
                    else session.settings.splice(i, 1);
                  }}
                >
                  <span>{i < 0 ? t('override') : t('reset')}</span>
                </button>
              </div>
            {/each}
          {/if}
          <div class="preferences">
            <label>
              {t('cps')}
              <input
                aria-label={t('pluginCps')}
                bind:value={list.current.cps}
                placeholder={t('useProfile')}
                inputmode="decimal"
              />
            </label>
            <label>
              {t('rs')}
              <input
                aria-label={t('pluginRs')}
                bind:value={list.current.rs}
                placeholder={t('noTarget')}
                inputmode="numeric"
              />
            </label>
            <label>
              {t('sceneFilter')}
              <input
                aria-label={t('pluginFilter')}
                bind:value={list.current.filter}
                inputmode="numeric"
              />
            </label>
          </div>
          <p class="note">
            {t('targetsHint')}
          </p>
          <div class="actions">
            <button
              onclick={() =>
                session.settings.push({ key: '', type: 'text', value: '' })}
            >
              {t('addSetting')}
            </button>
            <button
              disabled={!session.effective ||
                !Object.keys(session.effective).length}
              onclick={() => session.useSettings()}
            >
              {t('editSettings')}
            </button>
          </div>
          <p class="note">
            {t('settingsHint')}
          </p>
          {#each session.settings as setting, index (index)}<div
              class="setting"
            >
              <label>
                {t('name')}
                <input
                  aria-label={t('settingName', { number: index + 1 })}
                  bind:value={setting.key}
                  maxlength={128}
                />
              </label>
              <label>
                {t('type')}
                <select
                  aria-label={t('settingType', { number: index + 1 })}
                  bind:value={setting.type}
                  onchange={(event) => {
                    if (event.currentTarget.value === 'boolean')
                      setting.value = 'false';
                  }}
                >
                  <option value="text">{t('text')}</option><option
                    value="number"
                  >
                    {t('number')}
                  </option><option value="boolean">{t('boolean')}</option>
                </select>
              </label>
              <label>
                {t('value')}
                {#if setting.type === 'boolean'}<select
                    aria-label={t('settingValue', { number: index + 1 })}
                    bind:value={setting.value}
                  >
                    <option value="true">{t('true')}</option><option
                      value="false"
                    >
                      {t('false')}
                    </option>
                  </select>{:else}<input
                    aria-label={t('settingValue', { number: index + 1 })}
                    bind:value={setting.value}
                    maxlength={4096}
                  />{/if}
              </label>
              <button
                aria-label={t('removeSetting', { number: index + 1 })}
                onclick={() => session.settings.splice(index, 1)}
              >
                {t('remove')}
              </button>
            </div>{/each}
        </details>
      </fieldset>
    </div>
    <div
      class="actions run-controls"
      bind:this={runControls}
      style:--review-space={reviewSpace + 'px'}
    >
      {#if multi}
        <button
          data-variant="primary"
          disabled={!session.canRunEnabled || !enabled}
          onclick={() => {
            keepRunPosition();
            void session.runEnabled();
          }}
        >
          {t('runEnabled', { total: enabled })}
        </button>
      {/if}
      <button
        disabled={!session.canRun}
        onclick={() => {
          keepRunPosition();
          void session.start('check');
        }}
      >
        {t('run')}
      </button>
      <button
        data-alternate={session.batch ? t('cancelPlugin') : t('cancelChecks')}
        disabled={session.batch?.running
          ? session.batch.cancelled
          : !session.running || session.pending || session.accepting}
        onclick={() =>
          session.batch?.running
            ? session.batch.cancel()
            : void session.cancel()}
      >
        <span>{session.batch ? t('cancelChecks') : t('cancelPlugin')}</span>
      </button>
      {#if !choicesForPicker}
        <button
          disabled={!session.canRun}
          onclick={() => {
            keepRunPosition();
            void session.start('fix');
          }}
        >
          {t('previewFixes')}
        </button>
      {:else if Object.keys(choicesForPicker).length}
        {const caption = $derived(
          picked && Object.hasOwn(choicesForPicker, picked)
            ? pluginCaption(picked, choicesForPicker[picked]!, interfaceText())
            : t('chooseAction'),
        )}
        <div class="action-picker">
          <select
            aria-label={t('picker')}
            title={caption}
            bind:value={picked}
            disabled={!session.canRun}
          >
            <option value="">{t('chooseAction')}</option>
            {#each Object.entries(choicesForPicker) as [id, label] (id)}
              <option value={id}>
                {pluginCaption(id, label, interfaceText())}
              </option>
            {/each}
          </select>
          <span aria-hidden="true"><span>{caption}</span>▾</span>
        </div>
        <button
          data-variant="primary"
          disabled={!session.canRun || !Object.hasOwn(choicesForPicker, picked)}
          onclick={() => {
            keepRunPosition();
            previewChoices = choicesForPicker;
            void session.start('fix', picked);
          }}
        >
          {t('previewAction')}
        </button>
      {/if}
    </div>
    {#if session.validation}<p role="alert">{session.validation}</p>{/if}
  {/if}
  {#if session.pending && !view}<p role="status">{t('preparing')}</p>{/if}
  {#if session.accepting && preview}<p role="status">{t('accepting')}</p>{/if}
  {#if session.error}
    <p
      role="alert"
      title={session.errorDetail ||
        ((view?.problem?.kind === 'runnerFailed' ||
          view?.problem?.kind === 'invalidReply') &&
        session.error === t(view.problem.kind)
          ? (view.error ?? undefined)
          : undefined)}
    >
      {session.error}
    </p>
  {/if}
  {#if view?.canRetryPreview && session.current}
    <button
      disabled={!session.canRun}
      onclick={() => {
        keepRunPosition();
        void session.retryPreview();
      }}
    >
      {t('retryPreview')}
    </button>
  {/if}
  {#if session.uncertain}<section role="alert">
      <p>
        {t('uncertain')}
      </p>
      <button
        disabled={session.pending || session.accepting}
        onclick={() => void session.reconcile()}
      >
        {t('refreshAccepted')}
      </button>
    </section>{/if}
  {#if session.batch}
    {#key session.batch}<CheckerResults
        batch={session.batch}
        {subtitles}
        oncue={session.canClose ? oncue : undefined}
      />{/key}
  {/if}
  {#if view}
    {#if !general}
      <p role="status" data-plugin-phase={view.phase}>
        {t('reviewStatus', { phase: t(`phase_${view.phase}`) })}
      </p>
      {#if view.name}<h3 class="plugin-name">{view.name}</h3>{/if}
    {/if}
    {#if !session.current}<p role="alert">
        {t('contextChanged')}
      </p>{/if}
    {#if view.phase === 'reviewing' && session.current}
      <p class="note review-scope">
        {#if general && !preview}<strong>{view.name}</strong> ·
        {/if}
        {interfaceText().t('timing:scopeCount', { count: view.scopeCount })} · {t(
          'selectedCues',
          { total: view.selectionCount },
        )} ·
        {t(`coverage_${view.sceneCoverage}`)}
        <OlderSceneScan />
        {#if view.mode === 'check' && view.approximateTextWidth}
          · {t('approximate')}
        {/if}
        {#if view.cursorMs !== null}
          · {t('cursor', { position: formatTime(view.cursorMs) })}{/if}
      </p>
      <details class="effective" hidden={!!preview}>
        <summary>{t('effective')}</summary>
        <dl>
          <dt>{t('minimumGap')}</dt>
          <dd>{view.preferences.minimumBlankMs} ms</dd>
          <dt>{t('durationRange')}</dt>
          <dd>
            {view.preferences.minimumDurationMs}–{view.preferences
              .maximumDurationMs} ms
          </dd>
          <dt>{t('cps')}</dt>
          <dd>{view.preferences.cpsTarget}</dd>
          <dt>{t('rs')}</dt>
          <dd>{view.preferences.rsTargetIndex ?? t('noTarget')}</dd>
          <dt>{t('filterOffset')}</dt>
          <dd>{view.sceneFilterOffsetMs} ms</dd>
          <dt>{t('packageName')}</dt>
          <dd>{view.packageId}</dd>
          <dt>{t('fingerprint')}</dt>
          <dd>{view.fingerprint}</dd>
          {#each Object.entries(view.settings) as [name, value] (name)}<dt>
              {name}
            </dt>
            <dd>{String(value)}</dd>{/each}
        </dl>
      </details>
      {#if general && preview}
        {#if general.status}<p class="note">{general.status}</p>{/if}
      {:else if general}
        <section aria-label={t('selection')} class="general">
          {#if feedback && view.mode === 'check' && view.fingerprint}
            <label>
              <input
                type="checkbox"
                aria-label={t('enable')}
                disabled={!list.current.enabled}
                checked={feedback.enabled === list.current}
                onchange={(e) =>
                  e.currentTarget.checked
                    ? feedback.enable(list, view)
                    : feedback.disable()}
              />
              {t('enable')}
            </label>
            <p class="note">
              {t('how')}
              {#if feedback.enabled && feedback.enabled !== list.current}{t(
                  'replaces',
                  { source: feedback.source },
                )}{/if}
            </p>
          {/if}
          {#if session.action}<h4>
              {t('preview', {
                action: pluginCaption(
                  session.action,
                  general.actions[session.action] ?? session.action,
                  interfaceText(),
                ),
              })}
            </h4>
          {:else if general.cueIndex !== null}<h4>
              {t('first', { number: general.cueIndex })}
            </h4>
          {:else}<p>{t('details')}</p>{/if}
          {#if general.status}<p class="status-text">{general.status}</p>{/if}
          {#if general.columns.length}
            <dl class="values">
              {#each general.columns as [title, value], i (i)}
                <div>
                  <dt>{general.columnLabels?.[i] ?? title}</dt>
                  <dd>
                    {#if view.approximateTextWidth && value && /pixels?|balance/i.test(title)}≈
                    {/if}{value || '—'}
                  </dd>
                </div>
              {/each}
            </dl>
          {/if}
        </section>
      {:else}
        <section aria-label={t('pluginFindings')} aria-busy={session.pending}>
          <h3>{t('findings', { total: view.findingsTotal })}</h3>
          {#if !view.findingsTotal}<p>{t('noFindings')}</p>{:else}
            <PluginPages
              offset={view.findingsOffset}
              shown={view.findings.length}
              total={view.findingsTotal}
              disabled={!session.canStart}
              onpage={(start) => void session.page(start, view.changesOffset)}
            >
              <ol start={view.findingsOffset + 1}>
                {#each view.findings as finding, index (index)}<li>
                    {t('finding', {
                      id: finding.cueId,
                      message: finding.message,
                    })}
                  </li>{/each}
              </ol>
            </PluginPages>
          {/if}
        </section>
      {/if}
      {#if !general || view.mode === 'fix'}
        <section
          class="changes"
          aria-label={t('changes')}
          aria-busy={session.pending || session.accepting}
        >
          <h3>{t('proposals', { total: view.changesTotal })}</h3>
          {#if preview && view.changesTotal > view.rows.length}
            <p class="note">
              {t('allPages')}
            </p>
          {/if}
          {#if view.mode === 'fix' && view.changesTotal && view.approximateTextWidth}
            <p class="note">
              {t('lineBreaks')}
            </p>
          {/if}
          {#if view.mode === 'check'}<p>
              {t('readOnly')}
            </p>{:else if !view.changesTotal}<p>{t('noChanges')}</p>{/if}
          <PluginPages
            kind="changes"
            offset={view.changesOffset}
            total={view.changesTotal}
            shown={view.rows.length}
            disabled={!session.canStart}
            onpage={(start) => void session.page(view.findingsOffset, start)}
          >
            {#each view.rows as row, index (row.cueId)}<article>
                <h4>
                  {t('cueId', {
                    number: row.cueIndex + 1,
                    id: row.cueId,
                  })}{#if row.outsideScope}
                    · {t('outside')}{/if}
                </h4>
                {#if row.warning}
                  {const { part, markup } = $derived(row.warning)}
                  <p role="note">
                    {#if part}<strong>
                        {t(part === 'first' ? 'splitFirst' : 'splitSecond')}
                      </strong>{/if}
                    {#if markup}{t(
                        markup === 'tooLarge'
                          ? 'markupLarge'
                          : markup === 'placement'
                            ? 'markupPlacement'
                            : 'markupChanged',
                      )}{/if}
                  </p>
                {/if}
                <div class="comparison">
                  {#each [false, true] as after (after)}{const value = $derived(
                      after ? row.after : row.before,
                    )}
                    <div>
                      <strong>{t(after ? 'after' : 'before')}</strong>
                      <p>
                        {formatTime(value.startMs)} → {formatTime(value.endMs)}
                      </p>
                      <pre>{value.text.text}</pre>
                      {#if value.text.truncated}<p>
                          {t('truncatedText', { total: value.text.totalBytes })}
                        </p>
                        <button
                          disabled={!session.canStart}
                          onclick={() =>
                            void session.text(
                              view.changesOffset + index,
                              after,
                            )}
                        >
                          {t(after ? 'readAfter' : 'readBefore', {
                            number: row.cueIndex + 1,
                          })}
                        </button>{/if}
                    </div>{/each}
                </div>
              </article>{/each}
          </PluginPages>
          {#if session.detail}{const detail = $derived(session.detail)}
            <section aria-label={t('fullText')}>
              <h4>
                {t(detail.after ? 'modifiedText' : 'originalText', {
                  number: detail.row + 1,
                })}
              </h4>
              <PluginPages
                kind="text"
                offset={detail.chunk.offset}
                total={detail.chunk.totalBytes}
                shown={detail.chunk.nextOffset - detail.chunk.offset}
                disabled={!session.canStart}
                onpage={(start) =>
                  void session.text(detail.row, detail.after, start)}
              >
                <pre>{detail.chunk.text}</pre>
              </PluginPages>
            </section>{/if}
          {#if view.mode === 'fix' && view.changesTotal && !preview}<p>
              {t('acceptNotice')}
            </p>
            <button
              disabled={!session.canAccept}
              onclick={() => void accept()}
              data-alternate={session.accepting ? t('accept') : t('accepting')}
            >
              <span aria-live="polite">
                {session.accepting ? t('accepting') : t('accept')}
              </span>
            </button>{/if}
        </section>
      {/if}
      {#if view.logs.length}<details
          open={!!general && view.mode === 'fix' && !view.changesTotal}
        >
          <summary>{t('log', { total: view.logs.length })}</summary>
          <pre>{view.logs.join('\n')}</pre>
        </details>{/if}
    {/if}
  {/if}
</dialog>

<style>
  /* Keep the form mounted during folder review so cancelling restores it. */
  dialog > .review ~ :global(*) {
    display: none !important;
  }
  .actions + .actions {
    margin-top: 8px;
  }
  .review,
  .options,
  [role='alert'] {
    overflow-wrap: anywhere;
  }
  .capacity {
    font-variant-numeric: tabular-nums;
  }
  .excess {
    display: block;
  }
  .reserved {
    visibility: hidden;
  }
  .review label,
  .changes button,
  [role='alert'] button,
  dialog > button,
  .review button,
  .actions button {
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .review input {
    flex-shrink: 0;
  }
  .entries {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
    margin-bottom: 12px;
  }
  .parameter {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-block: 4px;
  }

  .parameter button {
    flex-shrink: 0;
    max-width: 60%;
    overflow-wrap: anywhere;
  }
  /* Reserve space for the longer action in either state. */
  button[data-alternate] {
    display: grid;
  }
  button[data-alternate]::before,
  button[data-alternate] span {
    grid-area: 1 / 1;
    align-self: center;
  }
  button[data-alternate]::before {
    content: attr(data-alternate);
    visibility: hidden;
  }

  dialog {
    color: var(--text);
    background: var(--surface-panel);
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    padding: 18px;
    width: min(900px, 92vw);
    height: min(820px, 85vh);
    scrollbar-gutter: stable;
    overflow: auto;
  }
  /* Leave room for the label and focus outline when WebKit scrolls back
     to a setting above the visible part of the dialog. */
  dialog:has(details[open] .preferences) {
    scroll-padding-block: 32px 10px;
  }
  dialog.compact {
    width: min(660px, 92vw);
    height: min(460px, 78vh);
    overflow-wrap: anywhere;
    padding-top: 0;
    scroll-padding-top: var(--header-height);
  }
  .compact header {
    position: sticky;
    top: 0;
    padding-block: 14px;
    background: var(--surface-panel);
    border-bottom: 1px solid var(--line);
  }
  .compact h2 {
    flex: 1 1 160px;
  }
  .compact h2,
  .action-picker span span {
    display: -webkit-box;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
  }
  .compact button {
    white-space: normal;
    overflow-wrap: anywhere;
    max-width: 100%;
  }
  @media (max-width: 640px) {
    .compact header {
      flex-direction: column;
      align-items: stretch;
      gap: 6px;
      padding-block: 8px;
    }
    .compact h2 {
      flex: none;
      font-size: 16px;
    }
    .compact .actions {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
    }
  }
  /* Like the pager, let the header scroll away on short screens. A wrapped
     title and buttons can otherwise cover most of a formatting warning. */
  @media (max-height: 450px) {
    .compact header {
      position: static;
    }
    dialog.compact {
      scroll-padding-top: 0;
    }
  }
  .compact .source {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .compact .note,
  .compact [role='note'],
  .compact .comparison p,
  .compact pre {
    margin: 6px 0;
  }
  .compact pre {
    padding-block: 4px;
  }
  .compact article {
    margin: 8px 0;
    border-top: 1px solid var(--line);
  }
  .compact .comparison > div:last-child strong {
    color: var(--ok);
  }
  .compact h3 {
    margin: 8px 0;
    font-size: 14px;
  }
  .handlers {
    margin-top: 10px;
    overflow-wrap: anywhere;
  }
  .handlers summary {
    font-variant-numeric: tabular-nums;
  }
  /* A trusted assignment reveals its opt-in without displacing other gestures. */
  .gesture {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
    align-items: center;
    gap: 4px 12px;
    margin-block: 12px;
  }
  .gesture label {
    margin: 0;
    min-width: 0;
  }
  .gesture label:first-child {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
  }
  .handlers select {
    min-width: 0;
    width: 100%;
  }
  .direct input {
    flex-shrink: 0;
  }
  @media (max-width: 800px) {
    .gesture,
    .gesture label:first-child {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .general {
    border-block: 1px solid var(--line-strong);
    padding-block: 12px;
    overflow-wrap: anywhere;
  }
  .actions.run-controls {
    position: relative;
    align-items: flex-start;
  }
  /* Overlap the replacement content instead of adding space after it. */
  .run-controls::after {
    content: '';
    position: absolute;
    top: 100%;
    width: 1px;
    height: var(--review-space);
    pointer-events: none;
  }
  /* Native selects only paint one line. Let long captions wrap in a
     fixed-height display while the select handles focus and interaction. */
  .action-picker {
    position: relative;
    width: min(100%, 360px);
  }
  .action-picker select {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
  }
  .action-picker > span {
    pointer-events: none;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 6px;
    align-items: center;
    padding: var(--field-pad-y) var(--field-pad-x);
    border: 1px solid var(--line-strong);
    background: var(--surface-field);
    border-radius: var(--radius-sm);
    overflow-wrap: anywhere;
    line-height: 1.25;
    min-height: calc(2.5em + 2 * var(--field-pad-y) + 2px);
  }
  .action-picker select:focus + span {
    outline: 2px solid var(--focus);
    outline-offset: 1px;
  }
  .action-picker select:disabled + span {
    opacity: 0.42;
  }
  .general .status-text {
    white-space: pre-wrap;
    font-variant-numeric: tabular-nums;
  }
  .general .values {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(90px, 1fr));
    gap: 12px;
    margin: 0;
  }
  .general .values dt {
    font-size: 12px;
    color: var(--text-muted);
  }
  .general .values dd {
    font-variant-numeric: tabular-nums;
    margin: 4px 0 0;
  }
  fieldset {
    min-width: 0;
    border: 1px solid var(--line-strong);
    border-radius: 8px;
  }
  @media (min-width: 840px) {
    .multi .options:not(:has(details[open])) {
      display: grid;
      grid-template-columns: 1.15fr 1fr;
      gap: 10px;
    }
  }
  .manifest bdi {
    white-space: pre-wrap;
  }
  .manifest {
    margin-block: 6px;
  }
  .plugin-path {
    min-width: 0;
    flex: 1 1 15rem;
    overflow-wrap: anywhere;
  }
  .multi .note {
    margin: 8px 0;
  }
  .multi .checker button[data-variant='quiet'] {
    padding-inline: 4px;
  }

  .checkers {
    overflow: auto;
    max-height: 164px;
    padding: 3px;
  }
  .checker {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    gap: 8px;
    align-items: center;
    margin-bottom: 4px;
  }
  .checker button:first-of-type {
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  [aria-pressed='true'] {
    border-color: var(--accent-text);
    background: var(--selection);
    color: var(--accent-text);
    background: var(--selection);
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  header,
  .actions {
    display: flex;
    gap: 10px;
    align-items: center;
    flex-wrap: wrap;
  }
  header {
    justify-content: space-between;
  }
  h2 {
    margin: 0;
    font-size: 18px;
  }
  h3 {
    font-size: 16px;
  }
  h4 {
    margin: 8px 0;
  }
  fieldset,
  article,
  section {
    margin: 12px 0;
  }
  label {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    margin: 6px 10px 6px 0;
  }
  .scope,
  .preferences,
  .setting {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 208px), 1fr));
    align-items: end;
    gap: 10px;
    margin-block: 12px;
  }
  .setting {
    grid-template-columns: repeat(3, minmax(0, 1fr)) auto;
  }
  .scope label,
  .preferences label,
  .setting label {
    display: grid;
    min-width: 0;
    margin: 0;
  }
  .automatic {
    border-bottom: 1px solid var(--line);
    padding-bottom: 6px;
    overflow-wrap: anywhere;
  }
  .automatic label {
    display: flex;
    margin: 4px 0;
  }
  .automatic input {
    flex-shrink: 0;
  }
  .scope label:last-child {
    display: flex;
    align-self: center;
  }
  .scope input {
    flex-shrink: 0;
  }
  .cursor {
    font-variant-numeric: tabular-nums;
  }
  .options input:not([type='checkbox']),
  .options select {
    min-width: 0;
    width: 100%;
  }
  @media (max-width: 760px) {
    .setting {
      grid-template-columns: minmax(0, 1fr);
    }
    .setting button {
      justify-self: start;
    }
  }
  .comparison {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
  }
  .comparison > div {
    min-width: 0;
  }
  pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-height: 300px;
    overflow: auto;
    background: var(--surface-field);
    padding: 8px;
  }
  dl {
    display: grid;
    grid-template-columns: 150px minmax(0, 1fr);
    gap: 6px;
  }
  .changes,
  .manifest,
  .effective,
  .review-scope,
  .plugin-name,
  [role='status'],
  ol {
    overflow-wrap: anywhere;
  }
  .manifest dl,
  .effective dl {
    grid-template-columns: minmax(0, min(42%, 14rem)) minmax(0, 1fr);
    gap: 8px 14px;
  }
  .manifest dd,
  .effective dd {
    font-variant-numeric: tabular-nums;
  }
  ol {
    margin: 0;
    padding-inline-start: 4em;
  }
  ol li {
    padding-block: 4px;
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .note {
    color: var(--text-muted);
    font-size: 12px;
  }
  @media (max-width: 600px) {
    .checker {
      grid-template-columns: auto minmax(0, 1fr) auto;
    }
    .checker button:first-of-type {
      grid-column: 2 / -1;
    }
    .checker button:nth-of-type(2) {
      grid-column: 2;
      justify-self: end;
    }
    .comparison {
      grid-template-columns: 1fr;
    }
  }
</style>
