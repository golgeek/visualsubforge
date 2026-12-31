<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { onMount, untrack } from 'svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import type { MediaStatus } from '../client';
  import { ResyncSession } from './resync-session.svelte';
  import { formatTime } from '../timeline/timeline';

  let {
    subtitles,
    media,
    target,
    onclose,
    onaccepted,
  }: {
    subtitles: DocumentSession;
    media: () => MediaStatus;
    target: string;
    onclose: () => void;
    onaccepted: () => void;
  } = $props();
  const text = $derived(interfaceText());
  const t = $derived(text.getFixedT(null, 'resync'));
  const number = $derived(new Intl.NumberFormat(text.language));
  const scale = $derived(
    new Intl.NumberFormat(text.language, {
      minimumFractionDigits: 6,
      maximumFractionDigits: 6,
    }),
  );
  const residual = $derived(
    new Intl.NumberFormat(text.language, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }),
  );
  function quantity(count: number) {
    return { count, total: number.format(count) };
  }
  function range(offset: number, length: number, total: number) {
    return t('range', {
      first: number.format(offset + 1),
      last: number.format(offset + length),
      total: number.format(total),
    });
  }
  const session = untrack(() => new ResyncSession(subtitles, media));
  let dialog: HTMLDialogElement;
  let choose: HTMLButtonElement;
  const view = $derived(session.view);
  const timeUs = (value: number) => formatTime(Math.round(value / 1000));
  onMount(() => {
    dialog.showModal();
    choose.focus();
    const timer = setInterval(() => void session.poll(), 250);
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
  aria-labelledby="resync-title"
  oncancel={(event) => {
    event.preventDefault();
    if (session.canClose) onclose();
  }}
>
  <h2 id="resync-title">{t('title')}</h2>
  <div class="content">
    <p>{t('intro')}</p>
    <dl>
      <dt>{t('source')}</dt>
      <dd class="source">
        <span>{session.source || t('chooseHelp')}</span>
        <button
          bind:this={choose}
          disabled={!session.canStart}
          onclick={() => void session.chooseSource()}
        >
          {t('choose')}
        </button>
      </dd>
      <dt>{t('subtitles')}</dt>
      <dd>
        {subtitles.snapshot.path ?? t('untitled')} · {t(
          'cues',
          quantity(subtitles.snapshot.cues.length),
        )}{#if subtitles.snapshot.dirty}
          · {t('unsaved')}{/if}
      </dd>
      <dt>{t('target')}</dt>
      <dd>{target}</dd>
    </dl>
    {#if subtitles.dirty}
      <section class="draft" aria-label={t('draft')}>
        <p>{t('draftHelp')}</p>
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
          <button disabled={!session.canClose} onclick={onclose}>
            {t('cancelResync')}
          </button>
        </div>
      </section>
    {/if}
    <div class="actions start">
      <button
        disabled={!session.canStart ||
          !session.source ||
          subtitles.dirty ||
          !media().loaded ||
          !subtitles.snapshot.cues.length}
        class="alternate"
        data-reserve={t(view ? 'analyze' : 'again')}
        onclick={() => void session.start()}
      >
        <span>{t(view ? 'again' : 'analyze')}</span>
      </button>
      <button
        class={{
          reserved:
            !session.running && !session.accepting && !session.cancelling,
        }}
        disabled={!session.canCancel}
        onclick={() => void session.cancel()}
      >
        {t('cancel')}
      </button>
    </div>
    {#if view?.phase === 'reviewing'}
      <p>
        {t('grid', {
          format: view.format.toUpperCase(),
          step: number.format(view.timeStepMs),
        })}
        {t(view.format === 'vtt' ? 'vtt' : 'timed')}
      </p>
      {#if !view.complete}
        <p class="error">{t('unresolved', quantity(view.unresolvedCues))}</p>
      {/if}
      <section aria-label={t('sections')}>
        <h3>{t('sections')}</h3>
        <p>{t('scaleHelp')}</p>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (Scrollable tables need keyboard focus for arrow/Page navigation.) -->
        <div
          class="table-scroll"
          tabindex="0"
          role="region"
          aria-label={t('sectionDetails')}
        >
          <table>
            <thead>
              <tr>
                <th>{t('sourceRange')}</th><th>{t('targetRange')}</th><th>
                  {t('scale')}
                </th><th>{t('evidence')}</th>
              </tr>
            </thead>
            <tbody>
              {#each view.sections as section, index (view.sectionOffset + index)}
                <tr>
                  <td>
                    {timeUs(section.sourceStartUs)} → {timeUs(
                      section.sourceEndUs,
                    )}
                  </td>
                  <td>
                    {timeUs(section.targetStartUs)} → {timeUs(
                      section.targetEndUs,
                    )}
                  </td>
                  <td>
                    {scale.format(
                      (section.targetEndUs - section.targetStartUs) /
                        (section.sourceEndUs - section.sourceStartUs),
                    )}×
                  </td>
                  <td>
                    {t('anchors', {
                      ...quantity(section.anchors),
                      error: residual.format(section.maxResidualUs / 1000),
                    })}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        {#if view.totalSections > 100}
          <nav aria-busy={session.pending} aria-label={t('sectionPages')}>
            <button
              disabled={!session.canStart || view.sectionOffset === 0}
              onclick={() =>
                void session.page(
                  view!.cueOffset,
                  Math.max(0, view!.sectionOffset - 100),
                )}
            >
              {t('previousSections')}
            </button>
            <span>
              {range(
                view.sectionOffset,
                view.sections.length,
                view.totalSections,
              )}
            </span>
            <button
              disabled={!session.canStart ||
                view.sectionOffset + view.sections.length >= view.totalSections}
              onclick={() =>
                void session.page(view!.cueOffset, view!.sectionOffset + 100)}
            >
              {t('nextSections')}
            </button>
          </nav>
        {/if}
      </section>
      <section aria-label={t('proposal')}>
        <h3>{t('proposed')}</h3>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (Scrollable tables need keyboard focus for arrow/Page navigation.) -->
        <div
          class="table-scroll"
          tabindex="0"
          role="region"
          aria-label={t('cueDetails')}
        >
          <table>
            <thead>
              <tr>
                <th>{t('cue')}</th><th>{t('text')}</th><th>
                  {t('original')}
                </th><th>{t('newTiming')}</th>
              </tr>
            </thead>
            <tbody>
              {#each view.cues as cue, index (cue.id)}
                <tr class={{ unresolved: cue.issue !== null }}>
                  <td>{number.format(view.cueOffset + index + 1)}</td><td
                    class="cue-text"
                  >
                    {cue.text}
                  </td>
                  <td>
                    {formatTime(cue.sourceStartMs)} → {formatTime(
                      cue.sourceEndMs,
                    )}
                  </td>
                  <td>
                    {#if cue.startMs !== null && cue.endMs !== null}{formatTime(
                        cue.startMs,
                      )} → {formatTime(
                        cue.endMs,
                      )}{:else if cue.issue === 'timedEffectsNeedReview' && view.format === 'vtt'}{t(
                        'vttReview',
                      )}{:else}{t([
                        cue.issue ?? 'unknownIssue',
                        'unknownIssue',
                      ])}{/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        {#if view.totalCues > 100}
          <nav aria-busy={session.pending} aria-label={t('cuePages')}>
            <button
              disabled={!session.canStart || view.cueOffset === 0}
              onclick={() =>
                void session.page(
                  Math.max(0, view!.cueOffset - 100),
                  view!.sectionOffset,
                )}
            >
              {t('previousCues')}
            </button>
            <span>
              {range(view.cueOffset, view.cues.length, view.totalCues)}
            </span>
            <button
              disabled={!session.canStart ||
                view.cueOffset + view.cues.length >= view.totalCues}
              onclick={() =>
                void session.page(view!.cueOffset + 100, view!.sectionOffset)}
            >
              {t('nextCues')}
            </button>
          </nav>
        {/if}
      </section>
    {/if}
    <p>{t('protection')}</p>
  </div>
  <div class="feedback">
    <p role="status" hidden={!!session.error}>
      {#if session.accepting}{t('accepting')}
      {:else if session.cancelling || view?.phase === 'cancelling'}{t(
          'cancelling',
        )}
      {:else if session.pending && view?.phase !== 'reviewing'}{t('working')}
      {:else if view?.phase === 'analyzing'}{t([view.stage, 'working'])}
      {:else if view?.phase === 'cancelled'}{t('cancelled')}
      {:else if view?.phase === 'reviewing'}{t('mapped', {
          ...quantity(view.totalCues),
          mapped: number.format(view.totalCues - view.unresolvedCues),
        })} · {t('matched', quantity(view.totalSections))}
      {/if}
    </p>
    <p class="error" role="alert" title={session.detail || undefined}>
      {session.error}
    </p>
  </div>
  <div class="footer">
    <button
      class="alternate"
      data-reserve={t(session.running ? 'close' : 'cancelClose')}
      disabled={!session.canClose}
      onclick={onclose}
    >
      <span>{t(session.running ? 'cancelClose' : 'close')}</span>
    </button>
    <button disabled={!session.canAccept} onclick={() => void accept()}>
      {t('accept')}
    </button>
  </div>
</dialog>

<style>
  dialog {
    border-color: var(--line-strong);
    border-radius: 8px;
    padding: clamp(8px, 2dvh, 18px);
    width: min(1080px, calc(100vw - 24px));
    height: min(850px, calc(100dvh - 24px));
    overflow-wrap: anywhere;
  }
  dialog[open] {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr) auto auto;
  }
  .content {
    overflow: auto;
    scrollbar-gutter: stable;
    scroll-padding-block: 4px;
    padding: 4px;
  }
  h2 {
    margin: 0 0 8px;
    font-size: 1.3em;
  }
  dl {
    display: grid;
    grid-template-columns: minmax(0, 23%) minmax(0, 1fr);
    gap: 8px 16px;
    align-items: baseline;
  }
  dt {
    font-weight: bold;
  }
  dd {
    margin: 0;
  }
  .source {
    /* A path and the translated prompt can have different baselines. */
    align-self: start;
    display: grid;
    grid-template-columns: minmax(0, 1fr) fit-content(50%);
    gap: 8px;
    align-items: center;
  }
  .source span {
    line-height: 1.4;
    height: 2lh;
    overflow: auto;
  }
  button {
    white-space: normal;
    max-width: 100%;
    min-width: 0;
  }
  .footer,
  .start,
  nav {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    width: min(100%, 32em);
  }
  .footer {
    margin-top: 8px;
    justify-self: end;
  }
  /* Use the larger translated label for sizing through asynchronous changes. */
  .alternate {
    display: grid;
    place-items: center;
  }
  .alternate::before,
  .alternate span {
    grid-area: 1/1;
  }
  .alternate::before {
    content: attr(data-reserve);
    visibility: hidden;
  }
  .reserved {
    visibility: hidden;
  }
  .draft .actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }
  nav {
    margin: 12px auto;
    width: min(100%, 44em);
    grid-template-columns: repeat(3, minmax(0, 1fr));
    align-items: stretch;
  }
  nav span {
    align-self: center;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  /* A failed request must not push the retry control out of the scrollport. */
  .feedback {
    box-sizing: content-box;
    line-height: 1.35;
    height: 2lh;
    border-top: 1px solid var(--line);
    padding-top: 4px;
    margin-top: 4px;
  }
  .feedback p {
    margin: 0;
    max-height: 100%;
    overflow: auto;
  }
  @media (max-height: 400px) {
    h2 {
      font-size: 1.1em;
      margin-bottom: 4px;
    }
    .footer {
      margin-top: 4px;
    }
    .content {
      padding-block: 0;
    }
  }
  .error,
  .unresolved {
    color: var(--err);
  }
  .draft {
    border: 1px solid var(--warn);
    padding: 12px;
    margin-bottom: 12px;
  }
  .table-scroll {
    max-height: clamp(10em, 28vh, 18em);
    overflow: auto;
    border: 1px solid var(--line-strong);
  }
  /* Keep pagination still when the last page has fewer rows. */
  .table-scroll:has(+ nav) {
    height: clamp(10em, 28vh, 18em);
  }
  table {
    border-collapse: collapse;
    table-layout: fixed;
    width: 100%;
    min-width: 68em;
    font-size: 1em;
    font-variant-numeric: tabular-nums;
  }
  th,
  td {
    padding: 8px;
    border-bottom: 1px solid var(--line);
    text-align: start;
    vertical-align: top;
  }
  th {
    position: sticky;
    top: 0;
    background: var(--surface-raised);
  }
  td {
    white-space: normal;
  }
  .cue-text {
    white-space: pre-wrap;
  }
  section:last-of-type th:first-child {
    width: 7em;
  }
  @media (max-width: 660px) {
    dl {
      display: block;
    }
    dd {
      margin: 4px 0 12px;
    }
    .source {
      grid-template-columns: minmax(0, 1fr);
    }
    .source span {
      height: 3lh;
    }
    nav {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    nav span {
      grid-column: 1/-1;
      grid-row: 1;
    }
  }
</style>
