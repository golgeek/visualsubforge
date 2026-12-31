<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import { lastFolder, rememberFolder } from './release-folder';
  import { catalogs } from '../i18n/catalogs';
  import { projectDefaults } from '../project/create-project';
  import {
    chooseReleaseFolder,
    releasePrepare,
    releasePublish,
    releaseCancel,
    type DocumentSnapshot,
    type ReleaseRecipe,
    type ReleaseSummary,
    type ReleaseWrite,
    type Codec,
  } from '../client';

  let {
    doc,
    selected,
    projectPath,
    saved,
    onremember,
    onclose,
  }: {
    doc: DocumentSnapshot;
    selected: number | null;
    projectPath?: string | undefined;
    saved: ReleaseRecipe | null;
    onremember: ((recipe: ReleaseRecipe) => void) | undefined;
    onclose: () => Promise<void>;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'conversion'));
  const original = untrack(() => doc);
  const defaults = projectDefaults(original, '');
  const codecs: Codec[] = [
    'utf-8',
    'windows-1252',
    'windows-1250',
    'windows-1251',
    'cp932',
  ];
  type Variant = ReleaseRecipe['files'][number];
  const choices = $derived([
    { key: null, label: 'ASS' },
    { key: 'extended', label: t('releaseExtended') },
    { key: 'basic', label: t('releaseNoTags') },
    { key: 'plain', label: t('releasePlain') },
  ] as const);
  const initial: ReleaseRecipe = {
    scope: 'all',
    precision: 'exact',
    files: [
      {
        enabled: true,
        srt: null,
        pattern: '{episode}.export.ass',
        codec: 'utf-8',
      },
      {
        enabled: true,
        srt: 'extended',
        pattern: '{episode}.export.srt',
        codec: 'utf-8',
      },
      {
        enabled: true,
        srt: 'basic',
        pattern: '{episode}.export.no-tags.srt',
        codec: 'utf-8',
      },
      {
        enabled: false,
        srt: 'basic',
        pattern: '{episode}.export.ansi.srt',
        codec: 'windows-1252',
      },
    ],
  };
  let recipe = $state<ReleaseRecipe>(
    untrack(() => structuredClone(saved ?? initial)),
  );
  let episode = $state(defaults.projectName);
  let folder = $state(
    untrack(() => lastFolder(projectPath) || defaults.folder),
  );
  type Change = NonNullable<ReleaseSummary['files'][number]['proposal']>;
  let changes = $state<Change[]>([]);
  let replacements = $state<Record<number, string>>({});
  let approvals = $state<string[]>([]);
  function resetReview() {
    approvals = [];
    changes = [];
    replacements = {};
    forget();
  }
  function changed(event: Event) {
    // Sampling changes only the preview. Keep the decisions, but require a
    // freshly prepared ticket and destination checks before publishing.
    if (
      event.target instanceof HTMLInputElement &&
      event.target.name === 'sample'
    )
      forget();
    else resetReview();
  }
  async function substitute(change: Change, all = false) {
    changes.push({
      ...change,
      all,
      replacement: replacements[change.index] ?? '',
    });
    replacements[change.index] = '';
    await review();
  }
  async function approve(id: string) {
    approvals = approvals.includes(id)
      ? approvals.filter((v) => v !== id)
      : [...approvals, id];
    await review();
  }
  let index = $state(
    untrack(() =>
      Math.max(
        0,
        original.cues.findIndex((c) => c.id === selected),
      ),
    ) + 1,
  );
  let remember = $state(true);
  let busy = $state<'preview' | 'write' | 'picker' | null>(null);
  let report = $state.raw<ReleaseSummary | null>(null);
  let written = $state.raw<ReleaseWrite[]>([]);
  let message = $state('');
  let offset = $state(0);
  let dialog: HTMLDialogElement;
  let results: HTMLDivElement;
  let ticket = '';
  let alive = true;
  const stale = $derived(doc !== original);
  const sample = $derived(original.cues[index - 1]);
  const canReview = $derived(
    !busy &&
      !stale &&
      !!episode &&
      !!folder &&
      !!sample &&
      recipe.files.some((f) => f.enabled),
  );
  const status = $derived(
    stale
      ? t('stale')
      : busy === 'preview'
        ? t('preparing')
        : busy === 'write'
          ? t('publishing')
          : message ||
            (report
              ? report.blocked
                ? t('releaseBlocked')
                : t('releaseReady')
              : t('releaseReviewHint')),
  );
  type FindingKey = Extract<
    keyof typeof catalogs.en.conversion,
    `issue_${string}` | `detail_${string}` | `releaseError_${string}`
  >;
  function finding(
    code: string,
    fallback: string,
    srt: boolean,
    detail = false,
  ) {
    const key =
      (detail ? 'detail_' : 'issue_') +
      code +
      (srt && code === 'event_fields_removed' ? '_srt' : '');
    return Object.hasOwn(catalogs.en.conversion, key)
      ? t(key as FindingKey)
      : detail
        ? fallback
        : t('releaseFailed');
  }
  function forget() {
    if (ticket) void releaseCancel(ticket).catch(() => {});
    ticket = '';
    report = null;
    offset = 0;
    message = '';
  }
  onMount(() => {
    dialog.showModal();
    return () => {
      alive = false;
      forget();
    };
  });
  async function close() {
    if (busy === 'write' || busy === 'picker') return;
    forget();
    await onclose();
  }
  async function browse() {
    busy = 'picker';
    try {
      const path = await chooseReleaseFolder(folder || defaults.folder);
      if (path && alive) {
        resetReview();
        folder = path;
      }
    } catch (error) {
      message = explain(error);
    } finally {
      busy = null;
    }
  }
  function flavor(file: Variant, key: string) {
    const next = choices.find((c) => (c.key ?? 'ass') === key);
    if (!next) return;
    file.srt = next.key;
    file.pattern = file.pattern.replace(
      /\.(ass|srt)$/i,
      next.key ? '.srt' : '.ass',
    );
    resetReview();
  }
  function explain(error: unknown) {
    if (error === 'stale') return t('stale');
    const key = 'releaseError_' + String(error);
    return Object.hasOwn(catalogs.en.conversion, key)
      ? t(key as FindingKey)
      : t('releaseFailed');
  }
  async function review(at = 0) {
    if (!canReview || !sample) return;
    forget();
    offset = at;
    const id = crypto.randomUUID();
    ticket = id;
    busy = 'preview';
    try {
      const next = await releasePrepare(
        original.generation,
        original.revision,
        id,
        {
          episode,
          folder,
          recipe: $state.snapshot(recipe),
          sampleId: String(sample.id),
          lossOffset: at,
          approvals: [...approvals],
          changes: $state.snapshot(changes),
        },
      );
      if (!alive || ticket !== id || stale) {
        void releaseCancel(id).catch(() => {});
        return;
      }
      report = next;
      await tick();
      results.scrollTop = 0;
      results.focus({ preventScroll: true });
      results.scrollIntoView({ block: 'nearest' });
    } catch (error) {
      if (alive && id === ticket) {
        approvals = [];
        message = explain(error);
      }
    } finally {
      if (alive) busy = null;
    }
  }
  async function publish() {
    if (!canReview || !ticket || !report || report.blocked) return;
    busy = 'write';
    const id = ticket;
    ticket = '';
    try {
      const replies = await releasePublish(id);
      if (!alive) return;
      written = [
        ...written.filter((old) => !replies.some((r) => r.index === old.index)),
        ...replies,
      ];
      const partial = replies.some((r) => r.error !== null);
      message = partial ? t('releasePartial') : t('complete');
      if (!partial && projectPath) rememberFolder(projectPath, folder);
      if (!partial && remember && onremember) {
        const reusable = $state.snapshot(recipe);
        for (const row of written)
          if (!row.error) reusable.files[row.index]!.enabled = true;
        onremember(reusable);
      }
      if (partial)
        for (const r of replies)
          if (!r.error) recipe.files[r.index]!.enabled = false;
      changes = changes.filter((c) =>
        replies.some((r) => r.index === c.index && !!r.error),
      );
      report = null;
      results.scrollTop = 0;
    } catch (error) {
      report = null;
      message = explain(error);
    } finally {
      approvals = [];
      busy = null;
    }
  }
</script>

<dialog
  bind:this={dialog}
  aria-label={t('releaseTitle')}
  oncancel={(event) => {
    event.preventDefault();
    void close();
  }}
>
  <header>
    <h2>{t('releaseTitle')}</h2>
    <span>
      {original.format?.name.toUpperCase() ?? 'SRT'} · {original.cues.length}
    </span>
  </header>
  <div class="body">
    <fieldset disabled={!!busy || stale} oninput={changed} onchange={changed}>
      <div class="path">
        <label>{t('releaseFolder')}<input bind:value={folder} /></label>
        <button onclick={() => void browse()}>{t('releaseBrowse')}</button>
      </div>
      <div class="pair">
        <label>{t('releaseEpisode')}<input bind:value={episode} /></label>
        <label>
          {t('releaseSample')}<input
            type="number"
            name="sample"
            min="1"
            max={original.cues.length}
            bind:value={index}
          />
        </label>
        <label>
          {t('releaseScope')}<select bind:value={recipe.scope}>
            <option value="all">{t('releaseAll')}</option><option
              value="speech"
            >
              {t('releaseSpeech')}
            </option><option value="signsAndSongs">{t('releaseSigns')}</option>
          </select>
        </label>
        <label>
          {t('precision')} · ASS<select bind:value={recipe.precision}>
            <option value="exact">{t('exact')}</option><option value="nearest">
              {t('nearest')}
            </option>
          </select>
        </label>
      </div>
      <p>{t('releaseHint', { pattern: '{episode}' })}</p>
      {#each recipe.files as file, i (i)}
        {const name = $derived(t('releaseVariant', { index: i + 1 }))}
        <div class={['file', { enabled: file.enabled }]}>
          <input
            type="checkbox"
            aria-label={name}
            bind:checked={file.enabled}
          />
          <select
            aria-label={name + ' · ' + t('format')}
            value={file.srt ?? 'ass'}
            onchange={(event) => flavor(file, event.currentTarget.value)}
          >
            {#each choices as item (item.label)}<option
                value={item.key ?? 'ass'}
              >
                {item.label}
              </option>{/each}
          </select>
          <select
            aria-label={name + ' · ' + t('releaseCodec')}
            bind:value={file.codec}
          >
            {#each codecs as codec (codec)}<option value={codec}>
                {codec.toUpperCase()}
              </option>{/each}
          </select>
          <input
            aria-label={name + ' · ' + t('releaseName')}
            bind:value={file.pattern}
          />
        </div>
      {/each}
    </fieldset>
    <div
      class="results"
      role="region"
      aria-label={t('report')}
      bind:this={results}
      tabindex="-1"
    >
      {#each written as result (result.index)}
        <p class={{ problem: !!result.error, success: !result.error }}>
          {result.name} · {result.error
            ? explain(result.error)
            : t('releaseWritten')}
        </p>
      {/each}
      {#if report}
        {#if report.omitted}<p>
            {t('releaseOmitted', {
              total: report.omitted,
              ids: report.omittedIds.join(', '),
            })}
          </p>{/if}
        {#each report.files as file (file.index)}
          <article
            class={{
              blocked:
                file.errors.length ||
                file.issues.some((i) => i.severity === 'blocked'),
            }}
          >
            <h3>{file.name}</h3>
            <small>
              {recipe.files[file.index]?.codec.toUpperCase()} · {t(
                'releaseStatus',
                { total: file.cues, bytes: file.bytes },
              )}
            </small>
            <pre>{file.sample ?? t('releaseSkipped')}</pre>
            {#each file.errors as error, i (i)}<p class="problem">
                {explain(error)}
              </p>{/each}
            {#if file.existing}
              {const id = $derived(file.existing)}
              <p>{file.path}</p>
              <button
                disabled={!!busy || stale}
                onclick={() => void approve(id)}
              >
                {approvals.includes(id)
                  ? t('releaseRevoke')
                  : t('releaseReplace')}
              </button>
            {/if}
            {#each file.changes as line, i (i)}<p>{line}</p>{/each}
            {#if changes.some((c) => c.index === file.index)}
              <button
                disabled={!!busy || stale}
                onclick={() => {
                  changes = changes.filter((c) => c.index !== file.index);
                  void review();
                }}
              >
                {t('releaseResetChanges')}
              </button>
            {/if}
            {#if file.proposal}
              {const change = $derived(file.proposal)}
              <p>#{change.cueId} · {change.before}</p>
              <label>
                {t('releaseChange', { text: change.original })}
                <input
                  maxlength="256"
                  disabled={!!busy || stale}
                  bind:value={replacements[file.index]}
                />
              </label>
              {#if changes.length >= 128}
                <p class="problem">{t('releaseLimit')}</p>
              {:else}
                <button
                  disabled={!!busy ||
                    stale ||
                    !replacements[file.index]?.trim()}
                  onclick={() => void substitute(change)}
                >
                  {t('releaseTry')}
                </button>
                <button
                  disabled={!!busy ||
                    stale ||
                    !replacements[file.index]?.trim()}
                  onclick={() => void substitute(change, true)}
                >
                  {t('releaseAllMatches', { text: change.original })}
                </button>
              {/if}
            {/if}
            {#each file.issues.filter((i) => i.severity === 'blocked') as issue (issue.code)}
              <p class="problem">
                {finding(
                  issue.code,
                  issue.message,
                  !!recipe.files[file.index]?.srt,
                )}
              </p>
              {#if issue.code === 'precision_required'}
                <button
                  disabled={!!busy || stale}
                  onclick={() => {
                    recipe.precision = 'nearest';
                    void review();
                  }}
                >
                  {t('nearest')}
                </button>
              {/if}
            {/each}
            {#if file.lossCount}
              <strong class="problem">
                {t('releaseLosses', { total: file.lossCount })}
              </strong>
              {#each file.losses as line, i (i)}<div>{line}</div>{/each}
            {/if}
            {#if file.issues.length}
              <details>
                <summary>
                  {t('releaseDetails', { total: file.issues.length })}
                </summary>
                {#each file.issues as issue (issue.code)}
                  <p class={{ problem: issue.severity === 'blocked' }}>
                    {issue.count} × {finding(
                      issue.code,
                      issue.message,
                      !!recipe.files[file.index]?.srt,
                    )}
                  </p>
                  {#each issue.examples as example, i (i)}<div class="example">
                      {example.cueId
                        ? '#' + example.cueId + ' · '
                        : ''}{finding(
                        issue.code,
                        example.detail,
                        !!recipe.files[file.index]?.srt,
                        true,
                      )}
                    </div>{/each}
                {/each}
              </details>
            {/if}
          </article>
        {/each}
        {#if offset > 0}<button
            disabled={!!busy}
            onclick={() => void review(offset - 40)}
          >
            {t('releasePrevious')}
          </button>{/if}
        {#if report.files.some((f) => f.lossCount > offset + 40)}<button
            disabled={!!busy}
            onclick={() => void review(offset + 40)}
          >
            {t('releaseNext')}
          </button>{/if}
      {:else if !written.length}
        <h3>{t('releaseSample')} · {index ?? '—'}</h3>
        <pre>{sample?.text.slice(0, 300) ?? ''}</pre>
        <p>{t('note')}</p>
      {/if}
    </div>
  </div>
  {#if onremember}<label class="remember">
      <input type="checkbox" disabled={!!busy} bind:checked={remember} />{t(
        'releaseRemember',
      )}
    </label>
  {/if}
  <div role="status" class={{ problem: stale || report?.blocked }}>
    {status}
  </div>
  <footer>
    <button
      disabled={busy === 'write' || busy === 'picker'}
      onclick={() => void close()}
    >
      {t('releaseClose')}
    </button>
    <button disabled={!canReview} onclick={() => void review()}>
      {t('releaseReview')}
    </button>
    <button
      class="primary"
      disabled={!canReview || !report || report.blocked}
      onclick={() => void publish()}
    >
      {t('releasePublish')}
    </button>
  </footer>
</dialog>

<style>
  dialog {
    width: min(96vw, 1020px);
    height: min(94vh, 700px);
    padding: 0;
    box-sizing: border-box;
    overflow: hidden;
    background: var(--surface-raised);
    color: inherit;
    border: 1px solid var(--line);
    border-radius: 8px;
    font-size: 13px;
    overflow-wrap: anywhere;
    line-height: 1.35;
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
  }
  header,
  footer,
  .remember {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    flex: none;
  }
  header {
    justify-content: space-between;
    border-bottom: 1px solid var(--line);
  }
  h2,
  h3,
  p {
    margin: 0;
  }
  h2 {
    font-size: 16px;
  }
  h3 {
    font-size: 14px;
  }
  footer {
    justify-content: end;
    border-top: 1px solid var(--line);
  }
  .body {
    display: grid;
    grid-template-columns: 1.12fr 1fr;
    min-height: 0;
    flex: 1;
  }
  fieldset,
  .results {
    padding: 14px;
    margin: 0;
    border: none;
    min-width: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    container-type: inline-size;
  }
  fieldset {
    border-right: 1px solid var(--line);
  }
  fieldset > *,
  .results > * {
    margin-bottom: 10px;
  }
  .pair,
  .path,
  .file {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: end;
    gap: 8px;
  }
  .path {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  label {
    display: grid;
    gap: 4px;
  }
  input:not([type='checkbox']),
  select {
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
    height: var(--control-height);
  }
  button {
    height: auto;
    min-height: var(--control-height);
    white-space: normal;
    overflow-wrap: anywhere;
  }
  article,
  .file {
    background: var(--surface-panel);
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 10px;
  }
  .file {
    grid-template-columns: auto minmax(0, 1.4fr) minmax(0, 1fr);
    align-items: center;
    gap: 6px;
  }
  .file.enabled {
    border-inline-start-color: var(--accent);
  }
  .file input:last-child {
    grid-column: 2/-1;
  }
  p,
  small,
  .example,
  header span {
    color: var(--text-muted);
  }
  .example {
    font-size: 12px;
  }
  pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font: inherit;
    background: var(--surface-base);
    padding: 8px;
    border-radius: 4px;
    margin: 7px 0;
  }
  details p {
    margin: 8px 0;
  }
  summary {
    cursor: pointer;
    color: var(--accent);
  }
  .blocked {
    border-color: var(--err);
  }
  .problem {
    color: var(--err);
  }
  .success {
    color: var(--ok);
  }
  [role='status'] {
    height: 2lh;
    overflow: auto;
    padding: 0 14px;
    flex: none;
  }
  @media (min-width: 801px) and (max-height: 790px) {
    fieldset {
      padding: 10px 14px;
    }
    fieldset > * {
      margin-bottom: 6px;
    }
    .file {
      padding: 5px 8px;
      gap: 4px 6px;
    }
    .pair {
      gap: 4px 8px;
    }
    label {
      gap: 2px;
    }
  }
  @media (max-width: 800px), (max-height: 490px) {
    .body {
      display: block;
      overflow: auto;
      scrollbar-gutter: stable;
    }
    fieldset,
    .results {
      padding: 8px;
      overflow: visible;
      scrollbar-gutter: auto;
    }
    header,
    footer,
    .remember {
      padding: 5px 8px;
      gap: 4px;
    }
    footer {
      display: grid;
      grid-template-columns: 0.7fr 1fr 1fr;
    }
    dialog {
      font-size: 12px;
    }
    button {
      min-width: 0;
      padding: 4px;
    }
  }
  @container (max-width:390px) {
    .file {
      grid-template-columns: auto minmax(0, 1fr);
    }
    .file select:last-of-type {
      grid-column: 2;
    }
    .pair {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
