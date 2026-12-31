<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import type { UpdateSession } from './update-session.svelte';
  const t = $derived(interfaceText().getFixedT(null, 'updates'));
  const failures = ['openFailed', 'dismissFailed', 'invalidVersion'] as const;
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
      <div class="copy">
        <span role="status">
          {t('available', { version: session.result.version })}
        </span>
        <div class="message">
          {#each failures as key (key)}
            <span aria-hidden="true">{t(key)}</span>
          {/each}
          {#if session.releaseError}<span
              role="alert"
              title={session.releaseError.detail || undefined}
            >
              {t(session.releaseError.key)}
            </span>{/if}
        </div>
      </div>
      <button {disabled} onclick={() => void session.view()}>
        {t('view')}
      </button>
      <button {disabled} onclick={() => void session.dismiss()}>
        {t('later')}
      </button>
    {:else if session.result?.kind === 'development'}
      <span role="status">{t('development')}</span>
      <button {disabled} onclick={() => void session.dismiss()}>
        {interfaceText().t('workspace:dismiss')}
      </button>
    {:else if session.result?.kind === 'current' || session.result?.kind === 'failed'}
      <span role="status">
        {session.result.kind === 'current'
          ? t('current')
          : t('failed', { reason: t(session.result.reason) })}
      </span>
      <button {disabled} onclick={() => void session.dismiss()}>
        {interfaceText().t('workspace:dismiss')}
      </button>
    {:else}
      <div class="copy message">
        <span aria-hidden="true">
          <strong>
            {session.consentError ? t('prompt') : t('consentFailed')}
          </strong>
          {t('privacy')}
        </span>
        <span>
          {#if session.consentError}<strong
              role="alert"
              title={session.consentError.detail || undefined}
            >
              {t('consentFailed')}
            </strong>{:else}<strong>{t('prompt')}</strong>{/if}
          {t('privacy')}
        </span>
      </div>
      <button
        disabled={disabled && !session.saving}
        aria-disabled={disabled || session.saving}
        onclick={() => void session.consent(true)}
      >
        {t('allow')}
      </button>
      <button
        disabled={disabled && !session.saving}
        aria-disabled={disabled || session.saving}
        onclick={() => void session.consent(false)}
      >
        {t('decline')}
      </button>
      <button
        disabled={disabled || session.saving}
        onclick={() => (session.postponed = true)}
      >
        {t('postpone')}
      </button>
    {/if}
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
  .message {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .message > span {
    grid-area: 1 / 1;
  }
  .message > [aria-hidden] {
    visibility: hidden;
  }
  [role='alert'] {
    color: var(--err);
  }
  .updates > span:first-child,
  .copy {
    flex: 1 1 16rem;
  }
</style>
