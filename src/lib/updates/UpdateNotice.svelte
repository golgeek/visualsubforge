<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import type { UpdateSession } from './update-session.svelte';
  const t = $derived(interfaceText().getFixedT(null, 'updates'));
  let {
    session,
    askForConsent,
    disabled,
  }: { session: UpdateSession; askForConsent: boolean; disabled: boolean } =
    $props();
</script>

{#if session.result || session.checking || (askForConsent && !session.postponed)}
  <section class="updates" aria-label={t('title')}>
    {#if session.checking}
      <span role="status">{t('checking')}</span>
    {:else if session.result?.kind === 'available'}
      <span role="status"
        >{t('available', { version: session.result.version })}</span
      >
      <button {disabled} onclick={() => void session.view()}>{t('view')}</button
      >
      <button {disabled} onclick={() => void session.dismiss()}
        >{t('later')}</button
      >
    {:else if session.result?.kind === 'development'}
      <span role="status">{t('development')}</span>
      <button {disabled} onclick={() => void session.dismiss()}
        >{interfaceText().t('workspace:dismiss')}</button
      >
    {:else if session.result?.kind === 'current' || session.result?.kind === 'failed'}
      <span role="status"
        >{session.result.kind === 'current'
          ? t('current')
          : t('failed', { reason: t(session.result.reason) })}</span
      >
      <button {disabled} onclick={() => void session.dismiss()}
        >{interfaceText().t('workspace:dismiss')}</button
      >
    {:else}
      <span><strong>{t('prompt')}</strong> {t('privacy')}</span>
      <button
        disabled={disabled || session.saving}
        onclick={() => void session.consent(true)}>{t('allow')}</button
      >
      <button
        disabled={disabled || session.saving}
        onclick={() => void session.consent(false)}>{t('decline')}</button
      >
      <button
        disabled={disabled || session.saving}
        onclick={() => (session.postponed = true)}>{t('postpone')}</button
      >
    {/if}
    {#if session.error}<span role="alert">{session.error}</span>{/if}
  </section>
{/if}

<style>
  .updates {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    padding: 0.3rem 0.6rem;
    /* The video backdrop paints over unpositioned grid children. */
    z-index: 2;
    background: var(--surface-panel);
    border-top: 1px solid var(--line);
    font-size: 0.85rem;
  }
  .updates > * {
    white-space: normal;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .updates span:first-child {
    flex: 1 1 16rem;
  }
</style>
