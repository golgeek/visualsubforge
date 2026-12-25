<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import type { SettingsRecovery } from './settings-recovery.svelte';
  let {
    recovery,
    disabled,
    review,
  }: { recovery: SettingsRecovery; disabled: boolean; review: () => void } =
    $props();
  const t = $derived(interfaceText().getFixedT(null, 'settings'));
</script>

<section aria-label={t('recovery')}>
  <span role="status"
    >{recovery.report?.conflicts.length
      ? t('betaNotice')
      : t('recoveryNotice')}</span
  >
  <button {disabled} onclick={review}>{t('reviewSettings')}</button>
  <button {disabled} onclick={() => (recovery.dismissed = true)}
    >{interfaceText().t('workspace:dismiss')}</button
  >
</section>

<style>
  section {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    padding: 0.3rem 0.6rem;
    z-index: 2;
    background: var(--surface-panel);
    border-top: 1px solid var(--line);
    font-size: 0.85rem;
  }
  span {
    flex: 1 1 16rem;
    overflow-wrap: anywhere;
  }
</style>
