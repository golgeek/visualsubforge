<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { onMount } from 'svelte';
  import { languageName, restrictionText } from './language';
  import type { ExtractionSession } from './extraction-session.svelte';
  const t = $derived(interfaceText().getFixedT(null, 'extraction'));
  let { session }: { session: ExtractionSession } = $props();
  let dialog: HTMLDialogElement;
  const labels: Record<string, string> = $derived({
    subrip: 'SRT',
    ass: 'ASS',
    ssa: 'SSA',
    webvtt: 'WebVTT',
    mov_text: t('mp4'),
  });
  onMount(() => dialog.showModal());
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="extraction-title"
  closedby={session.accepting ? 'none' : 'closerequest'}
  oncancel={(event) => {
    event.preventDefault();
    void session.cancel();
  }}
>
  <div class="tracks">
    <h2 id="extraction-title">{t('title')}</h2>
    <p>{session.path.split(/[\\/]/).pop()}</p>
    {#if session.error}<p role="alert" title={session.errorDetail || undefined}>
        {session.error}
      </p>{/if}
    {#if session.busy}<p role="status">
        {session.accepting
          ? t('opening')
          : session.extracting === null
            ? t('reading', { seconds: session.elapsed })
            : t('extracting', {
                index: session.extracting,
                seconds: session.elapsed,
              })}
      </p>{/if}
    {#if session.view?.listing}
      {#if !session.view.listing.tracks.length}<p>
          {t('empty')}
        </p>{/if}
      {#each session.view.listing.tracks as track (track.index)}
        <label class="track">
          <input
            type="radio"
            name="track"
            value={track.index}
            bind:group={session.selected}
            disabled={session.busy || !!track.unavailable}
          />
          <span>
            {t('track', {
              index: track.index,
              name: languageName(track.language, interfaceText()),
            })}{track.language ? ` (${track.language})` : ''}{track.title
              ? ` — ${track.title}`
              : ''}
            {labels[track.codec] ?? track.codec}
            {#if track.default}<small>{t('default')}</small>{/if}
            {#if track.forced}<small>{t('forced')}</small>{/if}
            {#if track.hearing_impaired}<small>{t('sdh')}</small>{/if}
            {#if track.unavailable}<span>
                {restrictionText(
                  session.view.trackRestrictions?.[track.index],
                  track.unavailable,
                  interfaceText(),
                )}
              </span>{/if}
          </span>
        </label>
      {/each}
    {/if}
  </div>
  <footer>
    <button disabled={session.accepting} onclick={() => void session.cancel()}>
      {interfaceText().t('workspace:cancel')}
    </button><button
      disabled={session.busy || session.selected === null}
      onclick={() => void session.extract()}
    >
      {t('extract')}
    </button>
  </footer>
</dialog>

<style>
  dialog {
    /* Keep actions under the pointer as progress and recovery text wrap. */
    width: min(48rem, 90vw);
    height: min(24rem, 90dvh);
    overflow: auto;
    overflow-wrap: anywhere;
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
  }
  .tracks {
    flex: 1;
    overflow: auto;
  }
  .track {
    display: flex;
    gap: 0.6rem;
    padding: 0.5rem;
  }
  .track input {
    flex: none;
  }
  small {
    margin-left: 0.5rem;
  }
  footer {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-top: 1rem;
  }
  footer button {
    white-space: normal;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  @media (max-height: 420px) {
    dialog {
      padding: 0.75rem;
    }
    h2,
    p {
      margin: 0 0 0.5rem;
    }
    footer {
      margin-top: 0.5rem;
    }
  }
</style>
