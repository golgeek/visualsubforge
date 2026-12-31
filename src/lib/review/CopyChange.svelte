<script lang="ts">
  import type { ReviewChange } from '../client';
  import { interfaceText } from '../i18n/interface.svelte';
  import type { ReviewSession } from './review-session.svelte';
  let {
    review,
    change,
    reference,
  }: { review: ReviewSession; change: ReviewChange; reference: boolean } =
    $props();
  const t = $derived(interfaceText().getFixedT(null, 'changes'));
  let result = $state.raw<{ row: ReviewChange; ok: boolean } | null>(null);
  let copying = $state(false);
  async function copy(context: 'plain' | 'discussion' | 'reference') {
    if (copying || review.loadingPage) return;
    const row = change;
    copying = true;
    result = null;
    const ok = await review.copyChange(row, context);
    result = { row, ok };
    copying = false;
  }
</script>

<div class="copy-change">
  <button
    aria-disabled={copying || review.loadingPage}
    onclick={() => void copy('plain')}
  >
    {t('copyChange')}
  </button>
  {#if review.threads(change).length}
    <button
      aria-disabled={copying || review.loadingPage}
      onclick={() => void copy('discussion')}
    >
      {t('copyDiscussion')}
    </button>
  {/if}
  {#if reference}
    <button
      aria-disabled={copying || review.loadingPage}
      onclick={() => void copy('reference')}
    >
      {t('copyReference')}
    </button>
  {/if}
  {#if result?.row === change}
    {#if result.ok}<span role="status">{t('copied')}</span>{:else}<span
        role="alert"
      >
        {t('copyFailed')}
      </span>{/if}
  {/if}
</div>

<style>
  .copy-change {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
    font-size: 11px;
    margin-block: 4px;
  }
  button {
    font-size: inherit;
    white-space: normal;
    overflow-wrap: anywhere;
    max-width: 100%;
  }
  [role='alert'] {
    color: var(--err);
  }
</style>
