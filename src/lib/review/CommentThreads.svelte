<script lang="ts">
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
  function revealEditorForm(form: HTMLFormElement) {
    if (!projection) return;
    const pane = form.closest<HTMLElement>('[aria-label="Original"]');
    if (pane)
      pane.scrollTop +=
        form.getBoundingClientRect().bottom -
        pane.getBoundingClientRect().bottom;
  }
</script>

{#if anchor}
  {#if threads.length}<span
      >{threads.length} {threads.length === 1 ? 'thread' : 'threads'}</span
    >{/if}
  <button
    class:unsent={review.drafts.has(anchor)}
    title={review.drafts.has(anchor) ? 'Resume unsent comment' : undefined}
    onclick={() => choose({ kind: 'post', target: anchor })}>Comment</button
  >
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
      onclick={() => choose({ kind: 'reply', target: t.id })}>Reply</button
    >
    <button
      onclick={() => {
        if (!review.name()) {
          choose({ kind: status, target: t.id });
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
{#snippet form(intent: Intent)}
  {@const writing = intent.kind === 'post' || intent.kind === 'reply'}
  <form
    use:revealEditorForm
    onsubmit={(e) => {
      e.preventDefault();
      post();
    }}
  >
    {#if !review.name()}<label
        >Your name on review comments <input
          required
          bind:value={name}
        /></label
      ><small>Shown to everyone who receives your review files</small>{/if}
    {#if writing}
      {@const label = intent.kind === 'post' ? 'Comment' : 'Reply'}
      {@const cue = change?.revised[0] ?? change?.original[0]}
      {@const description = cue
        ? `${label} on cue #${cue.source_index + 1}`
        : 'Reply on detached thread'}
      <label>
        {label}
        <textarea
          required
          readonly={!review.canCompose}
          value={draft?.text ?? ''}
          oninput={(e) =>
            review.writeDraft(
              intent.target,
              description,
              e.currentTarget.value,
            )}></textarea>
      </label>
    {/if}
    <button
      type="submit"
      disabled={(writing && !draft?.text.trim()) ||
        (!review.name() && !name.trim())}
      >{writing
        ? 'Post'
        : intent.kind === 'resolve'
          ? 'Resolve thread'
          : 'Reopen thread'}</button
    >
    <button
      type="button"
      onclick={() => {
        if (writing) review.drafts.delete(intent.target);
        choose(null);
      }}>{draft ? 'Discard' : 'Cancel'}</button
    >
  </form>
{/snippet}
{#if error}<p role="alert">{error}</p>{/if}

<style>
  .unsent {
    border-color: var(--accent);
    text-decoration: underline dotted;
  }
  section,
  form {
    padding: 0.4rem;
    border-inline-start: 2px solid var(--line-strong);
  }
  .message {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .current {
    outline: 1px solid currentColor;
  }
  label,
  small {
    display: block;
  }
  p {
    margin: 0.2rem 0;
  }
</style>
