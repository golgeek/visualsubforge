<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  let {
    title,
    dismiss,
    oncancel,
    children,
    actions,
  }: {
    title: string;
    dismiss: string;
    oncancel: () => void;
    children: Snippet;
    actions: Snippet;
  } = $props();
  let dialog: HTMLDialogElement;
  onMount(() => dialog.showModal());
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="review-prompt-title"
  oncancel={(event) => {
    event.preventDefault();
    oncancel();
  }}
>
  <header>
    <h2 id="review-prompt-title">{title}</h2>
    <button onclick={oncancel}>{dismiss}</button>
  </header>
  <section>{@render children()}</section>
  <footer>{@render actions()}</footer>
</dialog>

<style>
  dialog {
    width: min(580px, calc(100vw - 24px));
    max-height: calc(100dvh - 24px);
    padding: clamp(8px, 2dvh, 18px);
    background: var(--surface-raised);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    overflow-wrap: anywhere;
  }
  dialog[open] {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr) auto;
    gap: 8px;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  h2 {
    font-size: 1.2em;
    margin: 0;
  }
  dialog :global(button) {
    white-space: normal;
    min-width: 0;
    max-width: 100%;
  }
  header button {
    flex: none;
    max-width: 40%;
  }
  section {
    overflow: auto;
    padding: 4px;
    scroll-padding-block: 4px;
    scrollbar-gutter: stable;
  }
  section :global(p) {
    margin: 0.6em 0;
    line-height: 1.4;
  }
  footer {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    gap: 6px;
  }
</style>
