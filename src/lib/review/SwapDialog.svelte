<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import ReviewPrompt from './ReviewPrompt.svelte';
  let {
    path,
    onchoose,
  }: { path: string; onchoose: (choice: 'swap' | 'keep' | 'cancel') => void } =
    $props();
  const t = $derived(interfaceText().getFixedT(null, 'exchange'));
</script>

<ReviewPrompt
  title={t('swapTitle')}
  dismiss={t('cancel')}
  oncancel={() => onchoose('cancel')}
>
  <p>{t('swapHelp', { name: path.split(/[\\/]/u).at(-1) })}</p>
  {#snippet actions()}
    <button onclick={() => onchoose('swap')}>{t('swap')}</button>
    <button onclick={() => onchoose('keep')}>{t('keep')}</button>
  {/snippet}
</ReviewPrompt>
