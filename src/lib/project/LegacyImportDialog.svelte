<script module lang="ts">
  export interface LegacyImportChoice {
    outputPath: string | undefined;
    open: boolean;
  }
</script>

<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { recordedProfileName } from '../quality/profile-text';
  import { interfaceText } from '../i18n/interface.svelte';
  import { importWarningText, importReferenceText } from './legacy-import-text';
  import { LegacyImportSession } from './legacy-import-session.svelte';
  let {
    onclose,
    canOpen = true,
    initialPath = null,
  }: {
    onclose: (outputPath?: string, open?: boolean) => void;
    canOpen?: boolean;
    initialPath?: string | null;
  } = $props();
  const text = $derived(interfaceText());
  const t = $derived(text.getFixedT(null, 'legacyImport'));
  const number = $derived(new Intl.NumberFormat(text.language));
  const inputs = $derived([
    {
      field: 'mediaPath',
      label: t('media'),
      locate: t('locateMedia'),
      reset: t('resetMedia'),
    },
    {
      field: 'subtitlePath',
      label: t('subtitles'),
      locate: t('locateSubtitles'),
      reset: t('resetSubtitles'),
    },
  ] as const);
  const session = new LegacyImportSession();
  untrack(() => {
    if (initialPath)
      session.request = { ...session.request, path: initialPath };
  });
  const report = $derived(session.view?.report);
  let dialog: HTMLDialogElement;
  let receipt = $state<HTMLElement>();
  let failure = $state<HTMLParagraphElement>();
  // Publishing starts at the bottom of the report. Reveal its outcome once,
  // without pulling the user back on each subsequent status poll.
  $effect(() => {
    (receipt ?? failure)?.scrollIntoView({ block: 'nearest' });
  });
  onMount(() => {
    dialog.showModal();
    const timer = setInterval(() => void session.poll(), 400);
    return () => {
      clearInterval(timer);
      session.dispose();
    };
  });
  function close(open = false) {
    if (open && !canOpen) return;
    if (session.canClose) onclose(session.view?.outputPath ?? undefined, open);
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="legacy-import-title"
  oncancel={(event) => {
    event.preventDefault();
    close();
  }}
>
  <header>
    <h2 id="legacy-import-title">{t('title')}</h2>
    <button disabled={!session.canClose} onclick={() => close()}>
      {t('close')}
    </button>
  </header>
  <div class="content">
    <p>{t('intro')}</p>
    <fieldset disabled={!session.canConfigure}>
      <legend>{t('locations')}</legend>
      <button onclick={() => void session.pick('path')}>{t('choose')}</button>
      <p class="path">{session.request.path || t('empty')}</p>
      {#each inputs as input (input.field)}
        <div class="reference">
          <strong>{input.label}</strong>
          <p class="path">{session.request[input.field] || t('stored')}</p>
          <div class="choices">
            <button
              disabled={!session.request.path}
              onclick={() => void session.pick(input.field)}
            >
              {input.locate}
            </button>
            <button
              disabled={!session.request[input.field]}
              onclick={() => session.reset(input.field)}
            >
              {input.reset}
            </button>
          </div>
        </div>
      {/each}
    </fieldset>
    <div class="actions">
      <button disabled={!session.canStart} onclick={() => void session.start()}>
        {t('review')}
      </button>
      <button
        disabled={!session.running || session.pending}
        onclick={() => void session.cancel()}
      >
        {t('cancel')}
      </button>
    </div>
    {#if session.picking}<p role="status">{t('choosing')}</p>{/if}
    {#if (session.pending && !session.picking && !session.publishing) || session.view?.phase === 'preparing'}
      <p role="status">{t('inspecting')}</p>
    {/if}
    {#if session.publishing}<p role="status">{t('publishing')}</p>{/if}
    {#if session.view?.phase === 'cancelling'}<p role="status">
        {t('cancelling')}
      </p>{/if}
    {#if session.view?.phase === 'cancelled'}<p role="status">
        {t('cancelled')}
      </p>{/if}
    {#if session.view?.phase === 'stale' && !session.error}<p role="alert">
        {t('stale')}
      </p>{/if}
    {#if session.error}<p bind:this={failure} role="alert">
        {session.error}
      </p>{/if}
    {#if session.view?.phase === 'published'}
      <section bind:this={receipt} aria-label={t('created')}>
        <h3>{t('created')}</h3>
        <p class="path">{session.view.outputPath}</p>
        <p>{t('openHelp')}</p>
        <button
          disabled={!session.canClose || !canOpen}
          onclick={() => close(true)}
        >
          {t('open')}
        </button>
        {#if !canOpen}<p>{t('unavailable')}</p>{/if}
      </section>
    {/if}
    {#if report}
      <section aria-label={t('region')}>
        <h3>{t('summary')}</h3>
        <p class="path">{report.sourcePath}</p>
        {#each [report.media, report.subtitles] as reference (reference.field)}
          <article>
            <h4>
              {reference.overridden
                ? t('relocated', { field: reference.field })
                : reference.field}
            </h4>
            <dl>
              <dt>{t('original')}</dt>
              <dd>{reference.original || t('unspecified')}</dd>
              <dt>{t('selected')}</dt>
              <dd>
                {reference.resolved || reference.candidate || t('chooseLocal')}
              </dd>
            </dl>
            {#if reference.issue}<p role="alert">
                {importReferenceText(reference.issue, text)}
              </p>{/if}
          </article>
        {/each}
        {#if report.subtitleFormat}
          {const format = $derived(report.subtitleFormat.toUpperCase())}
          <p>
            {report.cueCount === null
              ? format
              : t('cues', {
                  format,
                  count: report.cueCount,
                  total: number.format(report.cueCount),
                })}
          </p>
        {/if}
        <p>
          {t('position', {
            position: number.format(report.positionMs),
            start: number.format(report.waveformStartMs),
            span: number.format(report.waveformSpanMs),
          })}
        </p>
        <p>
          {t('defaults', {
            profile: recordedProfileName(
              report.qualityProfileName,
              report.qualityProfileHash,
              text,
            ),
          })}
        </p>
        <p class="note">{t('note')}</p>
        {#if report.warnings.length}
          <h4>
            {t('notices', { total: number.format(report.warnings.length) })}
          </h4>
          <ul>
            {#each report.warnings as warning, index (index)}
              <li>
                <strong>
                  {warning.kind === 'interval'
                    ? t('intervalLabel')
                    : warning.line === null
                      ? warning.field
                      : t('line', {
                          field: warning.field,
                          line: number.format(warning.line),
                        })}
                </strong>
                {importWarningText(warning.kind, text)}
                {#if warning.value !== null}<span class="value">
                    {warning.value}
                  </span>{/if}
              </li>
            {/each}
          </ul>
        {/if}
        {#if session.view?.phase !== 'published'}
          {#if !report.canPublish && session.view?.phase === 'reviewing' && !session.running}
            <p role="alert">{t('resolve')}</p>
          {/if}
          <p>{t('destination')}</p>
          <button
            disabled={!session.canPublish}
            onclick={() => void session.publish()}
          >
            {t('create')}
          </button>
        {/if}
      </section>
    {/if}
  </div>
</dialog>

<style>
  dialog {
    width: min(780px, 96vw);
    height: min(720px, 96vh);
    padding: clamp(8px, 2vw, 18px);
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  dialog[open] {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
  .content {
    overflow: auto;
    scrollbar-gutter: stable;
    padding: 4px;
  }
  header,
  .choices,
  .actions {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  header {
    justify-content: space-between;
  }
  header button {
    max-width: 38%;
    flex-shrink: 0;
  }
  .actions,
  .choices {
    flex-wrap: wrap;
  }
  .actions {
    margin-top: 12px;
  }
  /* Reserve room for progress when replacing a reviewed file clears the
     report. Otherwise a narrow viewport can scroll the controls back up. */
  .actions:last-child {
    margin-bottom: 3lh;
  }
  button {
    white-space: normal;
    max-width: 100%;
    min-width: 0;
  }
  h2 {
    margin: 0;
    font-size: 1.4em;
  }
  h3 {
    font-size: 1.25em;
  }
  h4 {
    margin: 0;
    font-size: 1.1em;
  }
  fieldset {
    min-width: 0;
    margin: 0;
    border: 1px solid var(--line-strong);
  }
  legend {
    max-width: 100%;
  }
  .reference {
    margin-top: 16px;
  }
  .path {
    margin: 6px 0;
  }
  /* Keep the file controls in place when paths use a fallback font. */
  fieldset .path {
    line-height: 1.4;
    height: 2lh;
    overflow: auto;
  }
  article {
    border-left: 3px solid var(--line-strong);
    padding: 10px 12px;
    margin: 12px 0;
    background: var(--surface-raised);
  }
  dl {
    display: grid;
    grid-template-columns: minmax(0, 32%) minmax(0, 1fr);
    gap: 6px;
    margin-bottom: 0;
  }
  @media (max-width: 540px) {
    h2 {
      font-size: 1.2em;
    }
    dl {
      grid-template-columns: minmax(0, 42%) minmax(0, 1fr);
    }
    fieldset .path {
      height: 3lh;
    }
  }
  dd {
    margin: 0;
  }
  li {
    margin: 10px 0;
  }
  li strong,
  .value {
    display: block;
  }
  .value {
    white-space: pre-wrap;
  }
  .note,
  .value,
  dt {
    color: var(--text-muted);
  }
  [role='alert'] {
    color: var(--err);
  }
</style>
