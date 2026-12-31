<script lang="ts">
  import { DocumentFailure } from '../client';
  import { onMount, untrack } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import {
    chooseFile,
    encodingSamples,
    type EncodingSample,
    type DocumentAction,
    type DocumentSnapshot,
  } from '../client';

  type Change = Extract<DocumentAction, { kind: 'changeEncoding' }>['change'];
  let {
    doc,
    onchange,
    onclose,
  }: {
    doc: DocumentSnapshot;
    onchange: (doc: DocumentSnapshot, change: Change) => Promise<boolean>;
    onclose: () => Promise<void>;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'editor'));
  const original = untrack(() => doc);
  const input = original.decoding!;
  let selected = $state(input.codec);
  const same = $derived(selected === input.codec);
  const stale = $derived(doc !== original);
  let samples = $state.raw<EncodingSample[]>([]);
  let busy = $state(false);
  let problem = $state('');
  let dialog: HTMLDialogElement;
  let live = true;
  const explanation = $derived(
    {
      likely: t('encodingLikely'),
      ambiguous: t('encodingAmbiguous'),
      bom: t('encodingBom'),
      ascii: t('encodingAscii'),
      utf8: t('encodingUtf8'),
      confirmed: t('encodingConfirmed'),
    }[input.evidence],
  );
  onMount(() => {
    dialog.showModal();
    void encodingSamples(original.generation, original.revision)
      .then((result) => {
        if (!live) return;
        samples = result;
        if (!result.length) problem = t('encodingFailed');
      })
      .catch(() => {
        if (live) problem = t('encodingFailed');
      });
    return () => {
      live = false;
    };
  });
  async function apply(copy: boolean) {
    if (stale || busy || !samples.length) return;
    busy = true;
    problem = '';
    try {
      const save = copy || (!same && original.dirty);
      const path = save
        ? await chooseFile('saveSubtitles', original.path)
        : null;
      if ((save && !path) || !live || stale) return;
      const change: Change =
        copy && path
          ? { kind: 'utf8Copy', path }
          : same
            ? { kind: 'confirm', codec: selected }
            : { kind: 'reopen', codec: selected, backup: path };
      if (await onchange(original, change)) await onclose();
      else problem = t('encodingFailed');
    } catch (error) {
      if (live)
        problem =
          error instanceof DocumentFailure &&
          error.detail.kind === 'rejected' &&
          error.detail.reason
            ? error.message
            : t(
                copy || (!same && original.dirty)
                  ? 'encodingWriteFailed'
                  : 'encodingFailed',
              );
    } finally {
      if (live) busy = false;
    }
  }
</script>

<dialog
  bind:this={dialog}
  aria-label={t('encodingTitle')}
  oncancel={(event) => {
    event.preventDefault();
    if (!busy) void onclose();
  }}
>
  <header>
    <h2>{t('encodingTitle')}</h2>
    <strong>{input.codec.toUpperCase()}</strong>
  </header>
  <div class="scroll">
    <p>{explanation} {t('encodingHint')}</p>
    {#if original.dirty && (input.evidence === 'ambiguous' || input.evidence === 'likely')}
      <p>{t('encodingRetry')}</p>
    {/if}
    <div class="samples" aria-busy={!samples.length && !problem}>
      {#each samples as sample (sample.codec)}
        <label class={{ chosen: selected === sample.codec }}>
          <span>
            <input
              type="radio"
              name="encoding"
              value={sample.codec}
              bind:group={selected}
              disabled={busy || stale}
              aria-label={sample.codec.toUpperCase()}
            />{sample.codec.toUpperCase()}
          </span>
          <bdi>{sample.lines.join('\n')}</bdi>
        </label>
      {/each}
    </div>
    <p>{t('encodingReopen')}</p>
    {#if original.dirty}<p>{t('encodingBackup')}</p>{/if}
    <p>{t('encodingCopyHint')}</p>
  </div>
  <div role="status">{stale ? t('encodingStale') : problem}</div>
  <footer>
    <button disabled={busy} onclick={() => void onclose()}>
      {t('encodingCancel')}
    </button>
    <button
      disabled={busy || stale || !samples.length || !same}
      onclick={() => void apply(true)}
    >
      {t('encodingCopy')}
    </button>
    <button
      class="primary"
      disabled={busy ||
        stale ||
        !samples.length ||
        (!same && original.requiresSaveAs)}
      onclick={() => void apply(false)}
    >
      <span class={{ hidden: !same }} aria-hidden={!same}>
        {t('encodingConfirm')}
      </span>
      <span class={{ hidden: same }} aria-hidden={same}>
        {original.dirty ? t('encodingBackupAction') : t('encodingOpen')}
      </span>
    </button>
  </footer>
</dialog>

<style>
  dialog {
    width: min(94vw, 760px);
    height: min(94vh, 570px);
    padding: 0;
    box-sizing: border-box;
    overflow: hidden;
    background: var(--surface-raised);
    color: inherit;
    border: 1px solid var(--line);
    border-radius: 8px;
    font-size: 13px;
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
  }
  header,
  footer {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    justify-content: space-between;
    overflow-wrap: anywhere;
    flex: none;
  }
  header {
    border-bottom: 1px solid var(--line);
  }
  h2 {
    margin: 0;
    font-size: 16px;
  }
  footer {
    border-top: 1px solid var(--line);
    display: grid;
    grid-template-columns: 0.65fr 1fr 1.15fr;
  }
  button.primary {
    display: grid;
    place-items: center;
  }
  button.primary span {
    grid-area: 1/1;
    display: block;
    font: inherit;
  }
  .hidden {
    visibility: hidden;
  }
  button {
    height: auto;
    min-height: var(--control-height);
    white-space: normal;
    overflow-wrap: anywhere;
    min-width: 0;
  }
  .scroll {
    overflow: auto;
    flex: 1;
    padding: 0 14px;
    scrollbar-gutter: stable;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .samples {
    display: grid;
    gap: 10px;
    grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr));
  }
  label {
    display: block;
    border: 1px solid var(--line);
    padding: 10px;
    border-radius: 6px;
    cursor: pointer;
    background: var(--surface-panel);
  }
  label.chosen {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  span {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
  }
  bdi {
    display: block;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: 15px;
    margin-top: 8px;
  }
  [role='status'] {
    line-height: 1.2;
    height: 2lh;
    overflow: auto;
    overflow-wrap: anywhere;
    padding: 0 14px;
    color: var(--err);
    flex: none;
  }
  @media (max-width: 550px), (max-height: 420px) {
    footer,
    header {
      padding: 5px 8px;
      gap: 4px;
    }
    button {
      padding: 3px;
    }
    dialog {
      font-size: 12px;
    }
    h2 {
      font-size: 14px;
    }
  }
</style>
