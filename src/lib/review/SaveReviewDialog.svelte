<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import ReviewPrompt from './ReviewPrompt.svelte';
  let { onchoose }: { onchoose: (choice: 'save' | 'later') => void } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'exchange'));
</script>

<ReviewPrompt
  title={t('saveTitle')}
  dismiss={t('later')}
  oncancel={() => onchoose('later')}
>
  <p>{t('saveHelp')}</p>
  {#snippet actions()}
    <button onclick={() => onchoose('save')}>{t('save')}</button>
  {/snippet}
</ReviewPrompt>
