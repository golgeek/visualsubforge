<script lang="ts">
  import VisualStyle from './VisualStyle.svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import { onMount, untrack } from 'svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import {
    StyleSession,
    styleCaption as caption,
  } from './style-session.svelte';
  let {
    subtitles,
    frames = null,
    initial,
    onclose,
    onaccepted,
  }: {
    subtitles: DocumentSession;
    frames?: import('./style-properties').StyleFrames | null;
    initial: string;
    onclose: () => void;
    onaccepted: () => void;
  } = $props();
  const text = $derived(interfaceText());
  const t = $derived(text.getFixedT(null, 'styles'));
  function reveal(node: HTMLElement) {
    (node.closest('.feedback') ?? node).scrollIntoView({ block: 'nearest' });
  }
  const session = untrack(() => new StyleSession(subtitles));
  const format = $derived(subtitles.snapshot.format);
  let name = $state(
    untrack(() => {
      const styles = subtitles.snapshot.format?.styles ?? [];
      return styles.some((s) => s.name === initial)
        ? initial
        : (styles[0]?.name ?? '');
    }),
  );
  const style = $derived(format?.styles.find((s) => s.name === name));
  const summary = $derived(session.view?.summary);
  const obsoleteFailure = $derived(
    session.view?.phase === 'failed' && !session.current,
  );
  const invalidField = $derived(
    session.view?.problem?.kind === 'field' && session.current
      ? session.view.problem.name.toLowerCase()
      : null,
  );
  const reviewing = $derived(
    summary && session.view?.phase === 'reviewing' && session.current,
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
  async function accept() {
    if (await session.accept()) onaccepted();
  }
</script>

{#snippet warning()}
  {#if session.error && !obsoleteFailure}<p
      role="alert"
      id="style-error"
      title={session.detail || undefined}
      {@attach reveal}
    >
      {session.error}
    </p>{/if}
{/snippet}

<dialog
  bind:this={dialog}
  aria-labelledby="style-inspector-title"
  oncancel={(event) => {
    event.preventDefault();
    if (session.canClose) onclose();
  }}
>
  <header>
    <h2 id="style-inspector-title">
      {t('title', { format: format?.name.toUpperCase() ?? '' })}
    </h2>
    <button disabled={!session.canClose} onclick={onclose}>{t('close')}</button>
  </header>
  <p>{t('intro')}</p>
  {#if subtitles.dirty}
    <section class="draft" aria-label={text.t('fonts:draft')}>
      <p>{t('draftHelp')}</p>
      <button
        disabled={!session.canStart}
        onclick={() => void session.applyDraft()}
      >
        {text.t('fonts:apply')}
      </button>
      <button disabled={!session.canStart} onclick={() => subtitles.revert()}>
        {text.t('fonts:discard')}
      </button>
    </section>
  {/if}
  <label>
    {t('inspect')}
    <select
      aria-label={t('inspect')}
      bind:value={name}
      disabled={!!session.mode || session.pending || session.accepting}
    >
      {#each format?.styles ?? [] as item (item.name)}<option value={item.name}>
          {item.name}
        </option>{/each}
    </select>
  </label>
  <div class="actions">
    <button
      disabled={!session.canStart || subtitles.dirty || !style}
      onclick={() => void session.begin('edit', name)}
    >
      {t('edit')}
    </button>
    <button
      disabled={!session.canStart || subtitles.dirty || !style}
      onclick={() => void session.begin('copy', name)}
    >
      {t('copy')}
    </button>
    <button
      disabled={!session.canStart || subtitles.dirty}
      onclick={() => void session.begin('new', name)}
    >
      {t('new')}
    </button>
  </div>
  {#if !session.mode}{@render warning()}{/if}
  {#if session.mode}
    <h3>{t(session.mode === 'new' ? 'create' : session.mode)}</h3>
    <p>{t('help')}</p>
    {#if !session.formCurrent}<p role="alert">{t('outdated')}</p>{/if}
    <VisualStyle
      {frames}
      fields={session.fields}
      doc={subtitles.snapshot}
      styleName={session.mode === 'edit' ? name : null}
      disabled={session.pending || session.accepting}
      change={(key, value) => {
        const field = session.fields.find((f) => f.name.toLowerCase() === key);
        if (field?.editable) field.value = value;
      }}
    />
    <h3>{t('exactFields')}</h3>
    <table aria-label={t('editFields')}>
      <thead><tr><th>{t('field')}</th><th>{t('value')}</th></tr></thead><tbody>
        {#each session.fields as field (field.name)}
          <tr>
            <th scope="row" title={field.name}>{caption(field.name)}</th><td>
              {#if field.editable}<input
                  aria-label={t('input', { field: caption(field.name) })}
                  aria-invalid={invalidField === field.name.toLowerCase()
                    ? 'true'
                    : undefined}
                  aria-describedby={invalidField === field.name.toLowerCase()
                    ? 'style-error'
                    : undefined}
                  bind:value={field.value}
                  maxlength={field.name.toLowerCase() === 'name' ? 128 : 1024}
                  disabled={session.pending || session.accepting}
                />
              {:else}{field.value}<small>{t('preserved')}</small>{/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    <div class="actions">
      <button
        aria-disabled={!session.canStart ||
          !session.formCurrent ||
          subtitles.dirty}
        onclick={() => void session.start()}
      >
        {t('preview')}
      </button>
      <button
        disabled={!session.running || session.pending || session.accepting}
        onclick={() => void session.cancel()}
      >
        {t('cancel')}
      </button>
      <button
        disabled={!session.canStart}
        onclick={() => session.discardForm()}
      >
        {t('discard')}
      </button>
    </div>
  {:else if style}
    <table aria-label={t('fields')}>
      <thead><tr><th>{t('field')}</th><th>{t('value')}</th></tr></thead><tbody>
        {#each style.fields as [field, value] (field)}<tr>
            <th scope="row" title={field}>{caption(field)}</th><td>{value}</td>
          </tr>{/each}
      </tbody>
    </table>
  {:else}<p>{t('empty')}</p>{/if}
  <div class={{ feedback: session.mode && !reviewing }}>
    <p role="status">
      {session.pending
        ? t('pending')
        : session.view && !obsoleteFailure
          ? t(session.view.phase)
          : ''}
    </p>
    {#if session.mode && !reviewing}{@render warning()}{/if}
  </div>
  {#if reviewing && summary && session.view}
    <section aria-label={t('review')}>
      <h3>
        {t(summary.created ? 'created' : 'updated', { name: summary.name })}
      </h3>
      <p>
        {summary.affectedCues
          ? t('direct', { count: summary.affectedCues })
          : t('noDirect')}
        {summary.changedCues
          ? t('references', { count: summary.changedCues })
          : t('noReferences')}
        {summary.changedComments
          ? t('comments', { count: summary.changedComments })
          : t('noComments')}
        {t('rendering')}
      </p>
      {#if summary.referenceReviewCues}<p>
          {t('ambiguous', { count: summary.referenceReviewCues })}
        </p>{/if}
      <table aria-label={t('proposal')}>
        <thead>
          <tr>
            <th>{t('field')}</th><th>{t('before')}</th><th>{t('after')}</th>
          </tr>
        </thead><tbody>
          {#each summary.fields as field (field.name)}<tr>
              <th scope="row" title={field.name}>{caption(field.name)}</th><td>
                {field.before ?? t('added')}
              </td><td>{field.after}</td>
            </tr>{/each}
        </tbody>
      </table>
      {#if !session.view.changed}<p>{t('noChanges')}</p>{/if}
      <button disabled={!session.canAccept} onclick={() => void accept()}>
        {t('accept')}
      </button>
      {@render warning()}
    </section>
  {/if}
  <details>
    <summary>{t('script')}</summary>
    <table aria-label={t('script')}>
      <tbody>
        {#each format?.scriptInfo ?? [] as [field, value], index (index)}<tr>
            <th scope="row" title={field}>{caption(field, 'script')}</th><td>
              {value}
            </td>
          </tr>{/each}
      </tbody>
    </table>
  </details>
  <p class="note">{t('note')}</p>
</dialog>

<style>
  dialog {
    color: var(--text);
    background: var(--surface-panel);
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    padding: 18px;
    width: min(620px, 90vw);
    height: min(46rem, 85vh);
    overflow-wrap: anywhere;
    scrollbar-gutter: stable;
    scroll-padding-block: 10px;
    font-variant-numeric: tabular-nums;
    overflow: auto;
  }
  button {
    white-space: normal;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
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
  .draft p {
    flex-basis: 100%;
    margin: 0;
  }
  .draft,
  .actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    margin: 12px 0;
  }
  input {
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
  }
  small {
    display: block;
    color: var(--text-muted);
  }
  select {
    min-width: 0;
    flex: 1;
    max-width: 100%;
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
    padding: 4px 8px;
    border-bottom: 1px solid var(--line);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  th:first-child {
    width: 40%;
  }
  /* Allow a short status and a wrapping error to share the same space
     through pending and failed previews. Longer text can still expand. */
  .feedback {
    display: grid;
    align-content: start;
    gap: 4px;
    min-block-size: calc(3lh + 4px);
  }
  .feedback :global(p) {
    margin: 0;
  }
  @media (max-width: 560px) {
    .feedback {
      min-block-size: calc(4lh + 4px);
    }
    dialog {
      padding: 12px;
    }
    label {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 5px;
    }
    .actions button {
      flex: 1 1 9em;
    }
    th,
    td {
      padding-inline: 4px;
    }
  }
  [role='alert'] {
    color: var(--err);
  }
  .note {
    font-size: 12px;
    color: var(--text-muted);
  }
</style>
