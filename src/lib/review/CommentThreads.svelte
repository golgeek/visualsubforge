<script lang="ts">
  import { tick } from 'svelte';
  import { formatDateTime } from '../ui/date-format';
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
  type Intent = {
    kind: 'post' | 'reply' | 'resolve' | 'reopen';
    target: string;
  };
  let composer = $state.raw<Intent | null>(null);
  let error = $state('');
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
  function resolved(t: ReviewThread) {
    return (
      [...t.messages].reverse().find((m) => m.type !== 'comment')?.type ===
      'resolve'
    );
  }
  function choose(intent: Intent | null) {
    error = '';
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
    const pane = button.closest<HTMLElement>(
      projection ? '[aria-label="Original"]' : 'section[aria-label="Changes"]',
    );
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
    {#if threads.length}<span
        >{threads.length} {threads.length === 1 ? 'thread' : 'threads'}</span
      >{/if}
    <button
      class:unsent={review.drafts.has(anchor)}
      title={review.drafts.has(anchor) ? 'Resume unsent comment' : undefined}
      class="comment-action"
      onclick={(e) =>
        openForm(e.currentTarget, { kind: 'post', target: anchor })}
    >
      {@render bubble()}Comment</button
    >
  </div>
  {#if composer?.kind === 'post' && composer.target === anchor}
    {@render form(composer)}
  {/if}
{/if}
{#each threads as t (t.id)}
  {@const status = resolved(t) ? 'reopen' : 'resolve'}
  <section
    aria-label="Review thread"
    class:current={review.currentThread === t.id}
  >
    <strong>{status === 'reopen' ? 'Resolved' : 'Open'}</strong>
    {#each t.messages as m (m.id)}
      <p>
        <b>{m.author}</b> · <time>{formatDateTime(m.at_ms!)}</time>
      </p>
      <p class="message">
        {m.type === 'comment'
          ? m.text
          : m.type === 'resolve'
            ? 'Resolved this thread'
            : 'Reopened this thread'}
      </p>
      {#if !exported.includes(m.id) && (m.id !== t.first_message_id || t.messages.length === 1)}
        <button
          onclick={() =>
            void send({ kind: 'delete', threadId: t.id, messageId: m.id })}
          >Delete draft</button
        >
      {/if}
    {/each}
    <button
      class:unsent={review.drafts.has(t.id)}
      title={review.drafts.has(t.id) ? 'Resume unsent reply' : undefined}
      onclick={(e) =>
        openForm(e.currentTarget, { kind: 'reply', target: t.id })}
      >Reply</button
    >
    <button
      onclick={(e) => {
        if (!review.name()) {
          void openForm(e.currentTarget, { kind: status, target: t.id });
          return;
        }
        choose(null);
        void send({ kind: 'reply', threadId: t.id, event: status, text: null });
      }}>{status === 'reopen' ? 'Reopen' : 'Resolve'}</button
    >
    {#if composer && composer.target === t.id}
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
  {@const writing = intent.kind === 'post' || intent.kind === 'reply'}
  {@const label = intent.kind === 'post' ? 'Comment' : 'Reply'}
  {@const cue = change?.revised[0] ?? change?.original[0]}
  {@const description = cue
    ? `${label} on cue #${cue.source_index + 1}`
    : 'Reply on detached thread'}
  {@const action =
    intent.kind === 'resolve' ? 'Resolve thread' : 'Reopen thread'}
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
          aria-label="Your name"
          aria-describedby={error ? undefined : hintId}
          placeholder="Your name"
          bind:value={name}
        />
      {/if}
    </div>
    {#if writing}
      <textarea
        aria-label={label}
        placeholder={intent.kind === 'post'
          ? 'Write a comment…'
          : 'Write a reply…'}
        rows="2"
        required
        readonly={!review.canCompose}
        value={draft?.text ?? ''}
        oninput={(e) =>
          review.writeDraft(intent.target, description, e.currentTarget.value)}
      ></textarea>
    {/if}
    <div class="actions">
      {#if error}
        <span role="alert" title={error}>{error}</span>
      {:else if !review.name()}
        <span id={hintId}>Name visible to recipients</span>
      {/if}
      <button
        type="submit"
        data-variant="primary"
        disabled={(writing && !draft?.text.trim()) ||
          (!review.name() && !name.trim())}>{writing ? 'Post' : action}</button
      >
      <button
        type="button"
        data-variant="quiet"
        onclick={() => {
          if (writing) review.drafts.delete(intent.target);
          void dismiss();
        }}>{draft ? 'Discard' : 'Cancel'}</button
      >
    </div>
  </form>
{/snippet}
{#if error && !composer}<p role="alert">{error}</p>{/if}

<style>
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
    width: min(42%, 170px);
    height: 25px;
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
    background: var(--surface-panel);
    border-top: 1px solid var(--line);
    padding-top: 3px;
  }
  .actions span {
    font-size: var(--font-size-xs);
    margin-right: auto;
    line-height: 13px;
    max-height: 26px;
    overflow: auto;
    overflow-wrap: anywhere;
  }
  .actions [role='alert'] {
    color: var(--err);
  }
  /* Keep Post first in the tab sequence and at the right edge of the form. */
  .actions button[type='submit'] {
    order: 1;
  }
  .actions button {
    min-width: 62px;
    height: 26px;
    padding: 0 8px;
  }
</style>
