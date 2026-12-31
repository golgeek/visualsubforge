<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import type { Workspace } from '../workspace/workspace.svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import type { WorkspacePreferences } from '../settings/workspace-preferences.svelte';
  import type { CueNavigation } from './cue-navigation.svelte';
  const t = $derived(interfaceText().getFixedT(null, 'table'));
  let {
    workspace,
    subtitles,
    preferences,
    navigation,
  }: {
    workspace: Workspace;
    subtitles: DocumentSession;
    preferences: WorkspacePreferences;
    navigation: CueNavigation;
  } = $props();
  const statusId = $props.id();
  const suspended = $derived(navigation.following === 'suspended');
  const draftDirty = $derived(subtitles.dirty);
</script>

<div class="cue-followbar">
  <label>
    <input
      aria-label={t('metrics')}
      type="checkbox"
      bind:checked={preferences.showQualityMetrics}
    /> <span class="full">{t('metrics')}</span><span class="compact">
      {t('shortMetrics')}
    </span>
  </label>
  <label>
    <input
      type="checkbox"
      aria-label={interfaceText().t('waveform:follow')}
      checked={navigation.following !== 'off'}
      onchange={(e) => {
        navigation.setFollowing(e.currentTarget.checked);
      }}
    />
    <span class="full">{interfaceText().t('waveform:follow')}</span><span
      class="compact"
    >
      {t('shortFollow')}
    </span>
  </label>
  <!-- Keep the same footprint while following is paused or a draft is pending. -->
  <span
    id={statusId}
    class={['status', { reserve: !suspended }]}
    data-draft={t('draft')}
  >
    <span>{draftDirty ? t('draft') : t('paused')}</span>
  </span>
  <button
    class={{ reserve: !suspended }}
    aria-describedby={suspended ? statusId : undefined}
    title={suspended ? (draftDirty ? t('draft') : t('jump')) : undefined}
    aria-label={suspended ? t('jump') : undefined}
    disabled={!suspended ||
      draftDirty ||
      workspace.busy ||
      workspace.confirming}
    onclick={() => navigation.resumeFollowing()}
  >
    <span class="full" data-label={t('jump')}>
      {suspended ? t('jump') : ''}
    </span>
    <span class="compact" data-label={t('shortJump')}>
      {suspended ? t('shortJump') : ''}
    </span>
  </button>
</div>

<style>
  .cue-followbar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0;
    font-size: 11px;
    background: transparent;
    flex-wrap: wrap;
  }

  .cue-followbar label {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .cue-followbar button {
    padding: 2px 6px;
    white-space: normal;
  }
  .status {
    display: grid;
    max-width: 18em;
  }
  .status > span,
  .status::before {
    grid-area: 1/1;
  }
  .status::before {
    content: attr(data-draft);
  }
  .reserve,
  .status::before {
    visibility: hidden;
  }
  .reserve [data-label]::before {
    content: attr(data-label);
  }

  .compact {
    display: none;
  }
  @container cue-table (max-width: 1180px) {
    .compact {
      display: inline;
    }

    .full {
      display: none;
    }
    .status {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
</style>
