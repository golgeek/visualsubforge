<script lang="ts">
  import StlSettings from './StlSettings.svelte';
  import StlQuality from './StlQuality.svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import { catalogs } from '../i18n/catalogs';
  import { onMount, untrack } from 'svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import { ConversionSession } from './conversion-session.svelte';
  import type { ConversionOptions } from '../client';
  let {
    subtitles,
    oncue,
    onclose,
  }: {
    subtitles: DocumentSession;
    oncue?: (id: number) => void;
    onclose: (outputPath?: string) => void;
  } = $props();
  const text = $derived(interfaceText());
  const t = $derived(text.getFixedT(null, 'conversion'));
  const number = $derived(new Intl.NumberFormat(text.language));
  function quantity(count: number) {
    return { count, total: number.format(count) };
  }
  // Only fixed descriptions have detail keys. Preserve actual cue text, style
  // names, times, technical errors and unknown findings as escaped text.
  type FindingKey = Extract<
    keyof typeof catalogs.en.conversion,
    `issue_${string}` | `detail_${string}`
  >;
  function known(key: string): key is FindingKey {
    return Object.hasOwn(catalogs.en.conversion, key);
  }
  function finding(kind: 'issue' | 'detail', code: string, fallback: string) {
    const suffix =
      code === 'event_fields_removed' && report?.options.target === 'srt'
        ? '_srt'
        : '';
    const key = kind + '_' + code + suffix;
    return known(key) ? t(key) : fallback;
  }
  const session = untrack(() => new ConversionSession(subtitles));
  let index = $state(
    untrack(() =>
      Math.max(
        0,
        subtitles.snapshot.cues.findIndex((c) => c.id === subtitles.selected),
      ),
    ),
  );
  const formats: ConversionOptions['target'][] = ['srt', 'ass', 'ssa', 'stl25'];
  const stl = $derived(session.options.target === 'stl25');
  function label(format: ConversionOptions['target']) {
    return format === 'stl25' ? t('stl25') : format.toUpperCase();
  }
  const report = $derived(session.view?.report);
  const blocked = $derived(
    report?.issues.some((issue) => issue.severity === 'blocked'),
  );
  let dialog: HTMLDialogElement;
  onMount(() => {
    dialog.showModal();
    const timer = setInterval(() => void session.poll(), 400);
    return () => {
      clearInterval(timer);
      session.dispose();
    };
  });
  function reveal(node: HTMLElement) {
    node.scrollIntoView({ block: 'nearest' });
  }
  function close() {
    if (session.canClose) onclose(session.view?.outputPath ?? undefined);
  }
  function targetChanged(value: string) {
    const target = formats.find((format) => format === value);
    if (target)
      session.configure({
        target,
        precision:
          stl || target === 'stl25' ? 'exact' : session.options.precision,
      });
  }
  function precisionChanged(value: string) {
    if (value === 'exact' || value === 'nearest')
      session.configure({ ...session.options, precision: value });
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="conversion-dialog-title"
  oncancel={(event) => {
    event.preventDefault();
    close();
  }}
>
  <header>
    <h2 id="conversion-dialog-title">{t('title')}</h2>
    <button disabled={!session.canClose} onclick={close}>{t('cancel')}</button>
  </header>
  <div class="content">
    <p>{t('intro')}</p>
    {#if subtitles.dirty}
      <section aria-label={t('draft')}>
        <p>{t('draftHelp')}</p>
        <div class="actions">
          <button
            disabled={!session.canConfigure}
            onclick={() => void session.applyDraft()}
          >
            {t('apply')}
          </button>
          <button
            disabled={!session.canConfigure}
            onclick={() => subtitles.revert()}
          >
            {t('discard')}
          </button>
        </div>
      </section>
    {/if}
    <fieldset disabled={!session.canConfigure}>
      <legend>{t('options')}</legend>
      <p>{t('source', { format: session.source.toUpperCase() })}</p>
      <label>
        {t('target')}
        <select
          aria-label={t('format')}
          value={session.options.target}
          onchange={(event) => targetChanged(event.currentTarget.value)}
        >
          {#each formats.filter((format) => format !== session.source) as format (format)}
            <option value={format}>{label(format)}</option>
          {/each}
        </select>
      </label>
      <label>
        {t('precision')}
        <select
          aria-label={t('precisionLabel')}
          value={session.options.precision}
          disabled={session.options.target === 'srt'}
          onchange={(event) => precisionChanged(event.currentTarget.value)}
        >
          <option value="exact">{t('exact')}</option>
          <option value="nearest">{t(stl ? 'stlNearest' : 'nearest')}</option>
        </select>
      </label>
      <p class="note">{t(stl ? 'stlNote' : 'note')}</p>
    </fieldset>
    {#if stl}<StlSettings
        {session}
        cues={subtitles.snapshot.cues}
        generation={subtitles.snapshot.generation}
        revision={subtitles.snapshot.revision}
        bind:index
      />{/if}
    <div class="actions">
      <button disabled={!session.canStart} onclick={() => void session.start()}>
        {t('review')}
      </button>
      <button
        class="alternate"
        data-reserve={t(
          session.publishing ? 'cancelConversion' : 'cancelExport',
        )}
        disabled={!session.running || session.pending}
        onclick={() => void session.cancel()}
      >
        <span>
          {t(session.publishing ? 'cancelExport' : 'cancelConversion')}
        </span>
      </button>
    </div>
    {#if session.view?.phase === 'stale'}
      <p role="alert">{t('stale')}</p>
    {:else if report && session.view?.phase === 'cancelled'}
      <p role="status">{t('cancelled')}</p>
    {:else if !report}
      <!-- At the end of a scrolled dialog, shrinking the status would move
           the buttons under the pointer while a new review is pending. -->
      <p role="status" class="preparation" data-reserve={t('cancelled')}>
        <span>
          {#if session.view?.phase === 'cancelling'}{t('cancelling')}
          {:else if session.publishing}{t(
              'publishing',
            )}{:else if session.pending || session.view?.phase === 'preparing'}{t(
              'preparing',
            )}
          {:else if session.view?.phase === 'cancelled'}{t('cancelled')}{/if}
        </span>
      </p>
    {/if}
    {#if session.error && (!report || !session.current)}<p
        role="alert"
        title={session.detail || undefined}
        {@attach reveal}
      >
        {session.error}{#if stl && session.detail}
          — {session.detail}{/if}
      </p>{/if}
    {#if session.view?.phase === 'published'}
      <section aria-label={t('exported')} {@attach reveal}>
        <h3>{t('complete')}</h3>
        <p class="path">{session.view.outputPath}</p>
        <p>
          {t(
            session.view.options.target === 'stl25'
              ? 'stlOriginal'
              : 'original',
          )}
        </p>
      </section>
    {/if}
    {#if report && (session.current || session.view?.phase === 'published')}
      <section aria-label={t('report')}>
        <h3>
          {report.source.toUpperCase()} → {label(report.options.target)}
        </h3>
        <p>
          {t('cues', quantity(report.cues))}{#if report.outputBytes !== null}
            · {t('bytes', quantity(report.outputBytes))}{/if}
        </p>
        {#if stl}<StlQuality {session} {oncue} bind:index />{/if}
        {#if blocked}<p role="alert">{t('blocked')}</p>{/if}
        <p class="note">{t('bounds')}</p>
        {#each report.issues as issue (issue.code)}
          <article
            class={{
              blocked: issue.severity === 'blocked',
              loss: issue.severity === 'loss',
            }}
          >
            <h4>
              {t(
                issue.severity === 'blocked'
                  ? 'blocker'
                  : issue.severity === 'loss'
                    ? 'loss'
                    : 'notice',
                { total: number.format(issue.count) },
              )}
            </h4>
            <p>{finding('issue', issue.code, issue.message)}</p>
            {#if issue.examples.length}<details>
                <summary>
                  {t('examples', quantity(issue.examples.length))}
                </summary>
                <ul>
                  {#each issue.examples as example, index (index)}<li>
                      {#if example.cueId !== null}<strong>
                          {t('cue', { id: example.cueId })}
                        </strong> ·&nbsp;
                      {/if}{finding('detail', issue.code, example.detail)}
                      {#if stl && oncue && example.cueId !== null}<button
                          disabled={!session.canConfigure}
                          onclick={() => oncue?.(Number(example.cueId))}
                        >
                          {t('viewCue', { id: example.cueId })}
                        </button>{/if}
                    </li>{/each}
                </ul>
              </details>{/if}
          </article>
        {/each}
        {#if session.view?.phase !== 'published'}
          <p>{t('newFile')}</p>
          <button
            disabled={!session.canPublish}
            onclick={() => void session.publish()}
          >
            {t('choose')}
          </button>
          {#if session.error}
            <p
              class="progress"
              role="alert"
              title={session.detail || undefined}
              {@attach reveal}
            >
              {session.error}
            </p>
          {:else}
            <p class="progress" role="status">
              {session.view?.phase === 'cancelling'
                ? t('cancelling')
                : session.picking
                  ? t('picking')
                  : session.publishing
                    ? t('publishing')
                    : ''}
            </p>
          {/if}
        {/if}
      </section>
    {/if}
  </div>
</dialog>

<style>
  dialog {
    color: var(--text);
    background: var(--surface-panel);
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    padding: clamp(8px, 2dvh, 18px);
    width: min(780px, calc(100vw - 24px));
    height: min(740px, calc(100dvh - 24px));
    overflow-wrap: anywhere;
  }
  dialog[open] {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
  .content {
    padding: 4px;
    scroll-padding-block: 4px;
    scrollbar-gutter: stable;
    overflow: auto;
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  header {
    display: flex;
    align-items: center;
    gap: 10px;
    justify-content: space-between;
  }
  header button {
    flex: none;
    max-width: 45%;
  }
  .actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    width: min(100%, 35em);
    gap: 8px;
    margin-block: 12px;
  }
  button {
    white-space: normal;
    max-width: 100%;
    min-width: 0;
  }
  .preparation {
    display: grid;
  }
  .alternate {
    display: grid;
    place-items: center;
  }
  .preparation::before,
  .preparation span,
  .alternate::before,
  .alternate span {
    grid-area: 1/1;
  }
  .preparation::before,
  .alternate::before {
    content: attr(data-reserve);
    visibility: hidden;
  }
  .progress {
    min-height: 3lh;
  }
  [role='alert'] {
    color: var(--err);
  }
  h2 {
    margin: 0;
    font-size: 1.3em;
  }
  h3 {
    font-size: 1.15em;
  }
  h4 {
    margin: 0;
    font-size: 1em;
  }
  fieldset {
    min-width: 0;
    border: 1px solid var(--line-strong);
  }
  label {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    margin: 8px 0;
  }
  select {
    min-width: 0;
    max-width: 100%;
  }
  article {
    border-left: 3px solid var(--line-strong);
    padding: 10px 12px;
    margin: 12px 0;
    background: var(--surface-raised);
  }
  article.blocked {
    border-color: var(--err);
  }
  article.loss {
    border-color: var(--warn);
  }
  ul {
    padding-inline-start: 1.4em;
  }
  summary {
    cursor: pointer;
  }
  li {
    margin: 6px 0;
    white-space: pre-wrap;
  }
  .note {
    color: var(--text-muted);
    font-size: 0.95em;
  }
</style>
