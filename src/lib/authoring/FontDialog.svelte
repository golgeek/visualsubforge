<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { onMount, untrack } from 'svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import { FontSession } from './font-session.svelte';
  let {
    subtitles,
    mediaPath = '',
    oncue,
    onclose,
    onaccepted,
  }: {
    subtitles: DocumentSession;
    mediaPath?: string;
    oncue?: (id: number) => void;
    onclose: () => void;
    onaccepted: () => void;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'fonts'));
  const formats = {
    trueType: 'TrueType',
    openTypeCff: 'OpenType CFF',
    openTypeCff2: 'OpenType CFF2',
  };
  const session = untrack(() => new FontSession(subtitles));
  const defaultVideo = $derived(
    subtitles.snapshot.extractedFrom?.media_path || mediaPath,
  );
  const audit = $derived(session.view?.audit);
  const summary = $derived(session.view?.summary);
  function reveal(node: HTMLElement) {
    (node.closest('.feedback') ?? node).scrollIntoView({ block: 'nearest' });
  }
  let dialog: HTMLDialogElement;
  onMount(() => {
    dialog.showModal();
    void session.inspect();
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

{#snippet warning()}
  {#if session.error}
    <p role="alert" title={session.detail || undefined} {@attach reveal}>
      {session.error}
    </p>
  {/if}
{/snippet}

<dialog
  bind:this={dialog}
  aria-labelledby="font-dialog-title"
  oncancel={(event) => {
    event.preventDefault();
    if (session.canClose) onclose();
  }}
>
  <header>
    <h2 id="font-dialog-title">{t('title')}</h2>
    <button disabled={!session.canClose} onclick={onclose}>{t('close')}</button>
  </header>
  <p>{t('intro')}</p>
  {#if subtitles.dirty}
    <section class="draft" aria-label={t('draft')}>
      <p>{t('draftHelp')}</p>
      <button
        disabled={!session.canStart}
        onclick={() => void session.applyDraft()}
      >
        {t('apply')}
      </button>
      <button disabled={!session.canStart} onclick={() => subtitles.revert()}>
        {t('discard')}
      </button>
    </section>
  {/if}
  <div class="actions">
    <!-- Keep focus during a refresh. inspect() also checks canStart. -->
    <button
      aria-disabled={!session.canStart}
      onclick={() => void session.inspect()}
    >
      {t('refresh')}
    </button>
    <button
      disabled={session.canStart && !session.canPut}
      aria-disabled={!session.canPut}
      onclick={() => void session.pick()}
    >
      {t('addFile')}
    </button>
    <button
      disabled={!session.canPut || !session.editable}
      onclick={() => void session.pick(true)}
    >
      {t('replaceFile')}
    </button>
    <button
      disabled={!session.canChange || !session.editable}
      onclick={() => void session.remove()}
    >
      {t('previewRemoval')}
    </button>
  </div>
  <div class="feedback">
    <p role="status">
      {session.pending && !session.error
        ? t('pending')
        : session.view
          ? t(session.view.phase)
          : ''}
    </p>
    {#if !session.acceptanceError}{@render warning()}{/if}
  </div>
  <div class="video-actions">
    <button
      disabled={!session.running || session.pending || session.accepting}
      onclick={() => void session.cancel()}
    >
      {t('cancel')}
    </button>
    <button
      disabled={!session.canPut}
      onclick={() => void session.pickVideo(defaultVideo)}
    >
      {t('embed')}
    </button>
    {#if defaultVideo}
      <button
        disabled={!session.canPut}
        onclick={() => void session.pickVideo()}
      >
        {t('another')}
      </button>
    {/if}
  </div>
  <div class="video-actions">
    <button
      aria-disabled={!session.canStart || subtitles.dirty}
      onclick={() => void session.audit(null)}
    >
      {t('audit')}
    </button>
    {#if defaultVideo}<button
        aria-disabled={!session.canStart || subtitles.dirty}
        onclick={() => void session.audit(defaultVideo)}
      >
        {t('auditVideo')}
      </button>{/if}
  </div>
  {#if audit && session.current}
    <section class="coverage" aria-label={t('auditTitle')}>
      <h3>{t('auditTitle')}</h3>
      <p>{t('auditHint')}</p>
      {#if !audit.videoChecked}<p>{t('notScanned')}</p>{/if}
      {#if audit.previewLimit === 'installedFonts'}<p class="warn">
          {t('auditOmitted')}
        </p>
      {:else if audit.previewLimit === 'tooLarge'}<p class="warn">
          {t('tooLarge')}
        </p>{/if}
      {#if audit.incomplete}<p class="warn">{t('auditPartial')}</p>{/if}
      {#each audit.uncertain as id (id)}<button
          onclick={() => oncue?.(Number(id))}
        >
          {t('auditCue', { id })}
        </button>{/each}
      {#each audit.rows as row (row.name)}
        <article>
          <strong>{row.name}</strong>
          {#if row.cue}<button onclick={() => oncue?.(Number(row.cue))}>
              {t('auditCue', { id: row.cue })}
            </button>{/if}
          <div class="tags">
            {#if row.embedded}<span>{t('embedded')}</span>{/if}
            {#if row.attached}<span>{t('attached')}</span>{/if}
            {#if row.installed}<span>{t('installed')}</span>{/if}
            {#if !row.embedded && !row.attached && !row.installed}
              <span class="warn">
                {row.substitute
                  ? t('substitute', { family: row.substitute })
                  : t('unresolved')}
              </span>
            {/if}
          </div>
          {#if row.styles.length}<small>{row.styles.join(' · ')}</small>{/if}
          <p class={{ warn: !row.checked || row.missing > 0 }}>
            {row.checked
              ? t('auditCounts', {
                  total: row.characters,
                  missing: row.missing,
                })
              : t('auditUnknown')}
            {row.examples.join(' · ')}
          </p>
        </article>
      {/each}
      <p>{t('auditRelease')}</p>
    </section>
  {/if}
  {#if session.view?.videoFonts}
    {#if session.view.videoFonts.length}
      <label>
        {t('videoFont')}
        <select bind:value={session.videoSelected} disabled={!session.canPut}>
          {#each session.view.videoFonts as font (font.index)}<option
              value={font.index}
            >
              {t('option', {
                name: font.filename ?? t('fallback', { index: font.index }),
                type: font.mimetype ?? t('font'),
              })}
            </option>{/each}
        </select>
      </label>
      <button
        disabled={!session.canPut || session.videoSelected === null}
        onclick={() => void session.embedVideoFont()}
      >
        {t('preview')}
      </button>
      <p>{t('embedHelp')}</p>
    {:else}<p>{t('noVideoFonts')}</p>{/if}
  {/if}
  {#if session.inventory}
    {#if !session.inventoryCurrent}<p role="alert">{t('outdated')}</p>{/if}
    <p>{t('records', { count: session.inventory.total })}</p>
    {#if !session.inventory.complete}<p role="alert">{t('limit')}</p>{/if}
    {#if session.inventory.entries.length}
      <label>
        {t('attachment')}
        <select
          aria-label={t('attachment')}
          bind:value={session.selected}
          disabled={session.pending || session.accepting || session.running}
        >
          {#each session.inventory.entries as entry (entry.id)}<option
              value={entry.id}
            >
              {t('option', { name: entry.name, type: t(entry.kind) })}
            </option>{/each}
        </select>
      </label>
      {#if session.entry}
        <dl aria-label={t('details')}>
          <dt>{t('filename')}</dt>
          <dd>{session.entry.name}</dd>
          <dt>{t('encoded')}</dt>
          <dd>{session.entry.encodedBytes}</dd>
          <dt>{t('decoded')}</dt>
          <dd>{session.entry.decodedBytes ?? t('unavailable')}</dd>
          <dt>{t('fontFamily')}</dt>
          <dd>{session.entry.font?.family ?? t('unavailable')}</dd>
          <dt>{t('format')}</dt>
          <dd>
            {session.entry.font
              ? formats[session.entry.font.kind]
              : t('unsupported')}
          </dd>
          <dt>SHA256</dt>
          <dd>{session.entry.sha256 ?? t('unavailable')}</dd>
        </dl>
        {#if session.entry.problem}<p role="note" title={session.entry.problem}>
            {t(
              session.entry.kind === 'graphic'
                ? 'graphicProblem'
                : 'fontProblem',
            )}
          </p>{/if}
      {/if}
    {:else}<p>{t('empty')}</p>{/if}
    {#if session.inventory.entries.some((e) => e.kind === 'font' && e.problem)}<p>
        {t('requiresSupport')}
      </p>{/if}
  {/if}
  {#if summary && session.current && session.view?.phase === 'reviewing'}
    <section aria-label={t('review')}>
      <h3>{t(summary.action)}</h3>
      <table aria-label={t('proposal')}>
        <thead>
          <tr>
            <th>{t('property')}</th><th>{t('before')}</th><th>{t('after')}</th>
          </tr>
        </thead><tbody>
          <tr>
            <th>{t('filename')}</th><td>
              {summary.before?.name ?? t('none')}
            </td><td>{summary.after?.name ?? t('removed')}</td>
          </tr>
          <tr>
            <th>{t('family')}</th><td>
              {summary.before?.font?.family ?? '—'}
            </td><td>{summary.after?.font?.family ?? '—'}</td>
          </tr>
          <tr>
            <th>{t('decoded')}</th><td>
              {summary.before?.decodedBytes ?? 0}
            </td><td>{summary.after?.decodedBytes ?? 0}</td>
          </tr>
          <tr>
            <th>SHA256</th><td>{summary.before?.sha256 ?? '—'}</td><td>
              {summary.after?.sha256 ?? '—'}
            </td>
          </tr>
        </tbody>
      </table>
      <p>{t('size', { count: summary.documentBytes })}</p>
      {#if summary.action === 'remove'}<p>{t('fallbackWarning')}</p>{/if}
      {#if summary.previewFontsOmitted}<p role="alert">
          {t('omitted')}
        </p>{:else if summary.previewSizeExceeded}<p role="alert">
          {t('tooLarge')}
        </p>{/if}
      {#if !session.view.changed}<p>{t('noChange')}</p>{/if}
      <button disabled={!session.canAccept} onclick={() => void accept()}>
        {t('accept')}
      </button>
      {#if session.acceptanceError}{@render warning()}{/if}
    </section>
  {/if}
  <p class="note">{t('restrictions')}</p>
</dialog>

<style>
  .coverage {
    margin-block: 12px;
    padding: 12px;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--surface-raised);
  }
  .coverage p,
  .coverage h3 {
    margin: 6px 0;
  }
  .coverage article {
    border-top: 1px solid var(--line);
    padding-block: 8px;
  }
  .coverage strong {
    margin-inline-end: 12px;
  }
  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-block: 6px;
  }
  .tags span {
    background: var(--surface-base);
    padding: 3px 6px;
    border-radius: 4px;
  }
  .warn {
    color: var(--warn);
  }

  dialog {
    color: var(--text);
    background: var(--surface-panel);
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    padding: 18px;
    width: min(760px, 90vw);
    height: min(46rem, 85vh);
    scroll-padding-block: 10px;
    scrollbar-gutter: stable;
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
    overflow: auto;
  }
  button {
    white-space: normal;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .feedback {
    line-height: 1.25;
    margin-block: 8px;
    min-block-size: 3lh;
  }
  .feedback :global(p) {
    margin: 0;
  }
  [role='alert'] {
    color: var(--err);
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  .draft p {
    flex-basis: 100%;
    margin: 0;
  }
  .draft,
  .video-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-block: 10px;
  }
  header,
  .actions {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  header {
    justify-content: space-between;
  }
  .actions {
    flex-wrap: wrap;
  }
  h2 {
    margin: 0;
    font-size: 18px;
  }
  label {
    display: flex;
    gap: 10px;
    align-items: center;
  }
  select {
    min-width: 0;
    max-width: 100%;
    flex: 1;
  }
  dl {
    display: grid;
    grid-template-columns: min(40%, 11em) minmax(0, 1fr);
    gap: 7px;
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    margin: 12px 0;
    font-size: 13px;
  }
  th,
  td {
    text-align: left;
    padding: 5px;
    border-bottom: 1px solid var(--line);
    overflow-wrap: anywhere;
  }
  @media (max-width: 560px) {
    .feedback {
      min-block-size: 4lh;
    }
    dialog {
      padding: 12px;
    }
    label {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 5px;
      margin: 8px 0;
    }
    select {
      width: 100%;
    }
    .actions {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      align-items: stretch;
      gap: 6px;
      margin-block: 8px;
    }
    .video-actions button {
      flex: 1 1 100%;
    }
  }
  .note {
    color: var(--text-muted);
    font-size: 12px;
  }
</style>
