<script lang="ts">
  import { interfaceDateTime, interfaceText } from '../i18n/interface.svelte';
  import { tick } from 'svelte';
  import type { ReviewSession } from './review-session.svelte';
  import type { ReviewChange, ReviewThread, CommentEdit } from '../client';
  let {
    review,
    change,
    detached,
    projection = false,
  }: {
    review: ReviewSession;
    change?: ReviewChange;
    detached?: ReviewThread;
    projection?: boolean;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'comments'));
  type Intent = {
    kind: 'post' | 'reply' | 'resolve' | 'reopen';
    target: string;
  };
  let composer = $state.raw<Intent | null>(null);
  let error = $state('');
  let failedThread = $state<string>();
  let name = $state('');
  const hintId = $props.id();
  let activeForm: HTMLFormElement | undefined;
  let opener: HTMLButtonElement | undefined;
  // Distinguish identical content by the original occurrence and stable
  // working cue IDs. Replies follow the immutable thread, even when detached.
  const anchor = $derived(
    change &&
      JSON.stringify([
        change.key,
        change.original.map((q) => q.source_index),
        change.revised.map((q) => q.cue_id),
      ]),
  );
  const draft = $derived(
    composer && (composer.kind === 'post' || composer.kind === 'reply')
      ? review.drafts.get(composer.target)
      : undefined,
  );
  const threads = $derived(
    detached ? [detached] : change ? review.threads(change, projection) : [],
  );
  const exported = $derived(
    (projection ? review.visibleDiscussion : review.page?.discussion)
      ?.exported ?? [],
  );
  function resolved(thread: ReviewThread) {
    return (
      [...thread.messages].reverse().find((m) => m.type !== 'comment')?.type ===
      'resolve'
    );
  }
  function choose(intent: Intent | null) {
    error = '';
    failedThread = undefined;
    composer = intent;
  }
  async function send(edit: CommentEdit) {
    const submitted = composer;
    const result = await review.comment(edit, name, projection);
    if (
      !result &&
      submitted &&
      edit.kind !== 'delete' &&
      edit.text !== null &&
      review.drafts.get(submitted.target)?.text === edit.text
    ) {
      review.drafts.delete(submitted.target);
    }
    if (submitted !== composer) return;
    error = result ?? '';
    // Feedback below the last thread may be outside the visible dock.
    // Keep direct actions beside the affected thread's status.
    failedThread =
      result && !composer && edit.kind !== 'post' ? edit.threadId : undefined;
    if (!result && edit.kind !== 'delete' && !draft) choose(null);
  }
  function post() {
    if (!composer) return;
    const { kind, target } = composer;
    if (kind === 'post') {
      if (!change || target !== anchor || !draft) return;
      void send({
        kind: 'post',
        changeKey: change.key,
        sourceIndex: (change.original[0] ?? change.revised[0])!.source_index,
        text: draft.text,
      });
    } else {
      if (kind === 'reply' && !draft) return;
      void send({
        kind: 'reply',
        threadId: target,
        event: kind === 'reply' ? 'comment' : kind,
        text: draft?.text ?? null,
      });
    }
  }
  async function openForm(button: HTMLButtonElement, intent: Intent) {
    // Capture visibility before switching threads removes the old form.
    // Only the pane containing the action should scroll, never the workspace.
    const pane = button.closest<HTMLElement>('[data-comment-pane]');
    const trigger = button.getBoundingClientRect();
    const viewport = pane?.getBoundingClientRect();
    opener = button;
    choose(intent);
    await tick();
    const form = activeForm;
    if (!form || opener !== button || !pane || !viewport) return;
    if (
      !projection &&
      (trigger.bottom <= viewport.top || trigger.top >= viewport.bottom)
    )
      return;
    form
      .querySelector<HTMLElement>('input, textarea')
      ?.focus({ preventScroll: true });
    const bounds = pane.getBoundingClientRect();
    const area = form.getBoundingClientRect();
    if (area.bottom > bounds.bottom - 3)
      pane.scrollTop += Math.ceil(area.bottom - bounds.bottom) + 3;
    else if (area.top < bounds.top)
      pane.scrollTop += Math.floor(area.top - bounds.top) - 3;
  }
  async function dismiss() {
    choose(null);
    await tick();
    opener?.focus();
  }
</script>

{#if anchor}
  <div
    hidden={projection &&
      composer?.kind === 'post' &&
      composer.target === anchor}
  >
    {#if threads.length}<span>
        {t('count', { count: threads.length })}
      </span>{/if}
    <button
      class={['comment-action', { unsent: review.drafts.has(anchor) }]}
      title={review.drafts.has(anchor) ? t('resumeComment') : undefined}
      onclick={(e) =>
        openForm(e.currentTarget, { kind: 'post', target: anchor })}
    >
      {@render bubble()}{t('comment')}
    </button>
  </div>
  {#if composer?.kind === 'post' && composer.target === anchor}
    {@render form(composer)}
  {/if}
{/if}
{#each threads as thread (thread.id)}
  {const status = $derived(resolved(thread) ? 'reopen' : 'resolve')}
  <section
    aria-label={t('thread')}
    class={{ current: review.currentThread === thread.id }}
  >
    <strong>{status === 'reopen' ? t('resolved') : t('open')}</strong>
    {#if error && failedThread === thread.id}
      <span class="thread-error" role="alert">{error}</span>
    {/if}
    {#each thread.messages as m (m.id)}
      <p>
        <b>{m.author}</b> · <time>{interfaceDateTime(m.at_ms!)}</time>
      </p>
      <p class="message">
        {m.type === 'comment'
          ? m.text
          : m.type === 'resolve'
            ? t('didResolve')
            : t('didReopen')}
      </p>
      {#if !exported.includes(m.id) && (m.id !== thread.first_message_id || thread.messages.length === 1)}
        <button
          onclick={() =>
            void send({ kind: 'delete', threadId: thread.id, messageId: m.id })}
        >
          {t('delete')}
        </button>
      {/if}
    {/each}
    <button
      class={{ unsent: review.drafts.has(thread.id) }}
      title={review.drafts.has(thread.id) ? t('resumeReply') : undefined}
      onclick={(e) =>
        openForm(e.currentTarget, { kind: 'reply', target: thread.id })}
    >
      {t('reply')}
    </button>
    <button
      onclick={(e) => {
        if (!review.name()) {
          void openForm(e.currentTarget, { kind: status, target: thread.id });
          return;
        }
        choose(null);
        void send({
          kind: 'reply',
          threadId: thread.id,
          event: status,
          text: null,
        });
      }}
    >
      {t(status)}
    </button>
    {#if composer && composer.target === thread.id}
      {@render form(composer)}
    {/if}
  </section>
{/each}
{#snippet bubble()}
  <svg
    width="15"
    height="15"
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path
      d="M5 3h10a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H9l-5 3v-3.2A3 3 0 0 1 2 12V6a3 3 0 0 1 3-3Z"
    />
  </svg>
{/snippet}
{#snippet form(intent: Intent)}
  {const writing = $derived(intent.kind === 'post' || intent.kind === 'reply')}
  {const label = $derived(
    t(intent.kind === 'post' ? 'commentField' : 'replyField'),
  )}
  {const cue = $derived(change?.revised[0] ?? change?.original[0])}
  {const description = $derived(
    cue
      ? t(intent.kind === 'post' ? 'commentOn' : 'replyOn', {
          number: cue.source_index + 1,
        })
      : t('detached'),
  )}
  {const action = $derived(
    t(intent.kind === 'resolve' ? 'resolveThread' : 'reopenThread'),
  )}
  <form
    bind:this={activeForm}
    aria-label={writing ? description : action}
    onsubmit={(e) => {
      e.preventDefault();
      post();
    }}
  >
    <div class="byline">
      <strong>{@render bubble()}{writing ? description : action}</strong>
      {#if review.name()}
        <span class="author" title={review.name()}>{review.name()}</span>
      {:else}
        <input
          required
          aria-label={t('name')}
          aria-describedby={error ? undefined : hintId}
          placeholder={t('namePlaceholder')}
          bind:value={name}
        />
      {/if}
    </div>
    {#if writing}
      <textarea
        aria-label={label}
        placeholder={intent.kind === 'post'
          ? t('writeComment')
          : t('writeReply')}
        rows="2"
        required
        readonly={!review.canCompose}
        value={draft?.text ?? ''}
        oninput={(e) =>
          review.writeDraft(intent.target, description, e.currentTarget.value)}
      ></textarea>
    {/if}
    <div class={['actions', { status: !writing }]}>
      {#if error}
        <span role="alert" title={error}>{error}</span>
      {:else if !review.name()}
        <span id={hintId}>{t('nameHint')}</span>
      {/if}
      <button
        type="submit"
        data-variant="primary"
        disabled={(writing && !draft?.text.trim()) ||
          (!review.name() && !name.trim())}
      >
        {writing ? t('post') : action}
      </button>
      <button
        type="button"
        data-variant="quiet"
        data-alternate={t(draft ? 'cancel' : 'discard')}
        onclick={() => {
          if (writing) review.drafts.delete(intent.target);
          void dismiss();
        }}
      >
        {t(draft ? 'discard' : 'cancel')}
      </button>
    </div>
  </form>
{/snippet}
{#if error && !composer && !threads.some((thread) => thread.id === failedThread)}<p
    role="alert"
  >
    {error}
  </p>{/if}

<style>
  section,
  .byline strong,
  button {
    overflow-wrap: anywhere;
  }
  button {
    white-space: normal;
    max-width: 100%;
  }
  .comment-action,
  .byline strong {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--font-size-sm);
    font-weight: 500;
  }
  .comment-action {
    border-color: transparent;
    background: transparent;
    color: var(--text-muted);
    padding: 3px 5px;
    vertical-align: middle;
  }
  .unsent {
    color: var(--accent-text);
    border-color: var(--accent);
    text-decoration: underline dotted;
  }
  section {
    padding: 6px;
    border-inline-start: 2px solid var(--line-strong);
  }
  .message {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .current {
    outline: 1px solid currentColor;
  }
  p {
    margin: 0.2rem 0;
  }
  form {
    container: composer / inline-size;
    max-width: 640px;
    margin-block: 4px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-lg);
    background: var(--surface-field);
    font: 400 var(--font-size-sm)/1.4 var(--font-ui);
    overflow: hidden;
  }
  form:has(textarea:focus) {
    border-color: var(--accent);
  }
  .byline,
  .actions {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    min-height: 34px;
  }
  .byline strong {
    font-weight: 600;
    margin-right: auto;
  }
  .byline svg {
    color: var(--accent-text);
    flex: none;
  }
  .byline input,
  .author {
    min-width: 0;
    flex: 0 0 min(34%, 170px);
    width: 0;
    height: 25px;
    line-height: 1.1;
    padding: 3px 7px;
  }
  .byline input {
    background: var(--surface-panel);
  }
  .byline input:focus {
    outline: none;
    box-shadow: 0 0 0 1px var(--focus);
  }
  .author {
    text-align: right;
    color: var(--text-muted);
    text-overflow: ellipsis;
    overflow: hidden;
    white-space: nowrap;
  }
  textarea {
    display: block;
    width: 100%;
    height: 48px;
    resize: none;
    border-radius: 0;
    border: 0;
    padding: 5px 10px;
    font: 400 var(--font-size-md)/18px var(--font-ui);
  }
  /* Keep the name, one editable line and both actions visible in a short dock. */
  @container changes (max-height: 165px) {
    textarea {
      height: clamp(
        30px,
        calc(100cqh - 2.4 * var(--font-size-xs) - 52px),
        48px
      );
    }
  }
  @container changes (min-height: 166px) {
    textarea {
      height: 84px;
    }
  }
  textarea:focus {
    outline: none;
  }
  textarea::placeholder,
  input::placeholder,
  .actions span {
    color: var(--text-muted);
  }
  .actions {
    justify-content: flex-end;
    min-height: max(34px, calc(2.4 * var(--font-size-xs) + 8px));
    background: var(--surface-panel);
    border-top: 1px solid var(--line);
    padding-top: 3px;
  }
  .actions span {
    font-size: var(--font-size-xs);
    margin-right: auto;
    line-height: 1.2;
    max-height: 2.4em;
    min-width: 0;
    overflow: auto;
    overflow-wrap: anywhere;
  }
  /* Status confirmations have longer labels and no message field. */
  .actions.status {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
  .actions.status span {
    grid-column: 1 / -1;
  }
  .actions.status button {
    max-width: none;
  }
  @container composer (width < 24em) {
    textarea {
      max-height: 48px;
    }
    .actions:not(.status) {
      min-height: calc(3.6 * var(--font-size-xs) + 8px);
    }
    .actions span {
      max-height: 3.6em;
    }
  }
  .thread-error {
    margin-inline-start: 0.5em;
  }
  .thread-error,
  .actions [role='alert'] {
    color: var(--err);
  }
  /* Keep Post first in the tab sequence and at the right edge of the form. */
  .actions button[type='submit'] {
    order: 1;
  }
  /* Reserve both labels when typing turns Cancel into Discard. */
  .actions button[data-alternate] {
    display: grid;
    grid-template-rows: auto 0;
    align-content: center;
  }
  .actions button[data-alternate]::after {
    content: attr(data-alternate);
    visibility: hidden;
  }
  .actions button {
    min-width: 62px;
    max-width: calc(50% - 3px);
    flex-shrink: 0;
    min-height: 26px;
    padding: 0 8px;
  }
  @container composer (width < 24em) {
    .actions button {
      padding-inline: 4px;
    }
  }
</style>
