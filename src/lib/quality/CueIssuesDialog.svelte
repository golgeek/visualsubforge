<script lang="ts">
  import {
    findingSummary,
    expectedText,
    explanationText,
    manualText,
  } from './finding-text';
  import { interfaceText } from '../i18n/interface.svelte';
  import { measurement } from './cue-issue-detail';
  import { onMount } from 'svelte';
  import type { QualitySession } from './quality-session.svelte';
  import { cueIssueLabel, sceneCoverage } from './quality-display';
  const t = $derived(interfaceText().getFixedT(null, 'issues'));
  let {
    quality,
    cueId,
    onclose,
  }: {
    quality: QualitySession;
    cueId: number | null;
    onclose: (showFile?: boolean) => Promise<void>;
  } = $props();
  let dialog: HTMLDialogElement;
  // Keep the footer under the pointer if a refresh replaces the list with a notice.
  let bounds = $state<DOMRectReadOnly>();
  const projection = $derived(
    !quality.stale && quality.view?.selectedIssues?.cueId === String(cueId)
      ? quality.view.selectedIssues
      : null,
  );
  onMount(() => dialog.showModal());
</script>

<dialog
  bind:this={dialog}
  aria-label={t('dialog')}
  oncancel={(event) => {
    event.preventDefault();
    void onclose();
  }}
>
  <h2>{t('heading')}</h2>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users need focus here to scroll through the findings.) -->
  <div
    class="content"
    bind:contentRect={bounds}
    style:height={!projection && bounds?.height
      ? bounds.height + 'px'
      : undefined}
    role="region"
    aria-label={t('heading')}
    tabindex="0"
  >
    {#if projection}
      <p>{t('groups', { count: projection.count })}</p>
      {#if quality.view && quality.view.scenePendingCues > 0}
        <p>
          {sceneCoverage(
            quality.view.sceneCoverage,
            quality.view.sceneSnapshot,
            interfaceText(),
          )}
        </p>
      {/if}
      <ol start={projection.offset + 1}>
        {#each projection.issues as issue, index (index)}
          <li>
            <strong>{cueIssueLabel(issue.rule, interfaceText())}</strong>
            {#each issue.findings as finding, findingIndex (findingIndex)}
              {const advice = $derived(
                findingSummary(finding, interfaceText()),
              )}
              {const reason = $derived(
                explanationText(finding, interfaceText()),
              )}
              <p>
                {advice}<br />
                {measurement(finding, interfaceText())} · {expectedText(
                  finding,
                  interfaceText(),
                )}
                {#if reason !== advice}<br />{reason}{/if}
                {#if finding.language?.manualReason}<br />{manualText(
                    finding,
                    interfaceText(),
                  )}{/if}
              </p>
            {/each}
          </li>
        {/each}
      </ol>
      {#if projection.count > 200}
        <button
          disabled={projection.offset === 0}
          onclick={() =>
            (quality.selectedOffset = Math.max(0, projection.offset - 200))}
        >
          {t('previous')}
        </button>
        <button
          disabled={projection.offset + projection.issues.length >=
            projection.count}
          onclick={() => (quality.selectedOffset = projection.offset + 200)}
        >
          {t('next')}
        </button>
      {/if}
    {:else}<p title={quality.detail || undefined}>
        {quality.error || t('updating')}
      </p>{/if}
  </div>
  <footer>
    <button onclick={() => void onclose(true)}>{t('file')}</button>
    <button onclick={() => void onclose()}>{t('close')}</button>
  </footer>
</dialog>

<style>
  dialog {
    width: min(620px, 85vw);
    max-height: 90vh;
    overflow-wrap: anywhere;
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
  }
  h2,
  footer {
    flex: none;
  }
  .content {
    min-height: 0;
    overflow: auto;
  }
  h2,
  p,
  ol {
    margin-block: 4px;
  }
  footer {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 6px;
  }
  button {
    max-width: 100%;
    white-space: normal;
  }
  @media (max-height: 400px) {
    dialog {
      padding: 8px;
    }
    h2 {
      font-size: 1.05em;
    }
  }
  ol {
    padding-inline-start: 25px;
  }
  li {
    padding: 7px 0;
    border-bottom: 1px solid var(--line);
  }
  p {
    color: var(--text-muted);
  }
</style>
