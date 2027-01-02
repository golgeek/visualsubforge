<script lang="ts">
  import ResyncDialog from '../timing/ResyncDialog.svelte';
  import FontDialog from '../authoring/FontDialog.svelte';
  import type { PluginList } from '../authoring/plugin-batch.svelte';
  import PluginDialog from '../authoring/PluginDialog.svelte';
  import ConversionDialog from '../authoring/ConversionDialog.svelte';
  import StyleInspector from '../authoring/StyleInspector.svelte';
  import TextDialog from '../authoring/TextDialog.svelte';
  import type { SettingsRecovery } from '../settings/settings-recovery.svelte';
  import SettingsDialog from '../settings/SettingsDialog.svelte';
  import type { WorkspaceDialogsState } from './workspace-dialogs.svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import type { MediaSession } from '../media/media-session.svelte';
  import type { QualitySession } from '../quality/quality-session.svelte';
  import type { Preferences } from '../client';
  import type { UpdateSession } from '../updates/update-session.svelte';
  let {
    dialogs,
    plugins,
    quality,
    subtitles,
    media,
    mediaPath,
    qualityContext,
    sceneState,
    preferences,
    recovery,
    updates,
  }: {
    dialogs: WorkspaceDialogsState;
    plugins: PluginList;
    quality: QualitySession;
    subtitles: DocumentSession;
    media: MediaSession;
    mediaPath: string;
    qualityContext: number;
    sceneState: { qualityKey: string };
    preferences: Preferences;
    recovery?: SettingsRecovery;
    updates: UpdateSession;
  } = $props();
  const workspaceModal = $derived(dialogs.modal);
  const doc = $derived(subtitles.snapshot);
  const status = $derived(media.status);
</script>

{#if workspaceModal.identity === 'resync'}
  <ResyncDialog
    {subtitles}
    media={() => status}
    target={mediaPath}
    onclose={() => void dialogs.closeResync()}
    onaccepted={() => void dialogs.closeResync(true)}
  />
{/if}
{#if workspaceModal.identity === 'fonts' && doc.format && subtitles.styled}
  <FontDialog
    oncue={(id) => void dialogs.openAuthoringCue(id, 'fonts')}
    {mediaPath}
    {subtitles}
    onclose={() => void dialogs.closeAuthoring()}
    onaccepted={() => void dialogs.closeAuthoring(true)}
  />
{/if}
{#if workspaceModal.identity === 'plugins'}
  <PluginDialog
    list={plugins}
    preview={dialogs.pluginPreview}
    oncue={(id) => void dialogs.openPluginCue(id)}
    {subtitles}
    {media}
    context={() => `${qualityContext}/${sceneState.qualityKey}`}
    onclose={() => void dialogs.closeAuthoring()}
    onaccepted={() => void dialogs.closeAuthoring(true)}
  />
{/if}
{#if workspaceModal.identity === 'conversion'}
  <ConversionDialog
    {subtitles}
    oncue={(id) => void dialogs.openAuthoringCue(id, 'conversion')}
    onclose={(path) => void dialogs.closeAuthoring(false, path)}
  />
{/if}

{#if workspaceModal.identity === 'styles' && doc.format && subtitles.styled}
  <StyleInspector
    frames={status.loaded && status.videoStream !== null
      ? {
          status,
          settled: media.settledPosition,
          onseek: async (seconds) => {
            const session = status.session;
            if (
              !status.paused &&
              !(await media.command({ kind: 'pause', paused: true }))
            )
              return false;
            return (
              status.session === session &&
              media.command({ kind: 'seek', seconds })
            );
          },
        }
      : null}
    {subtitles}
    initial={subtitles.style}
    onclose={() => void dialogs.closeAuthoring()}
    onaccepted={() => void dialogs.closeAuthoring(true)}
  />
{/if}
{#if workspaceModal.identity === 'text'}
  <TextDialog
    {subtitles}
    initial={dialogs.textOperation}
    onclose={(operation) => void dialogs.closeText(operation)}
    onaccepted={(operation) => void dialogs.closeText(operation, true)}
    onnavigate={(id, start, end, operation) =>
      void dialogs.navigateText(id, start, end, operation)}
  />
{/if}
{#if workspaceModal.identity === 'settings'}
  <SettingsDialog
    {recovery}
    {updates}
    {preferences}
    checks={quality}
    onprojectapply={(epoch, profile, timing) =>
      dialogs.applyProjectRules(epoch, profile, timing)}
    onapply={(value, projectOwned) =>
      dialogs.acceptSettings(value, projectOwned)}
    onclose={(policyUncertain) => void dialogs.closeSettings(policyUncertain)}
  />
{/if}
