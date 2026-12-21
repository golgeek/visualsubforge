<script lang="ts">
  import { diagnosticDetail } from '../ui/error-message';
  import { interfaceText } from '../i18n/interface.svelte';
  import { sceneSnapshotKey } from '../quality/quality-display';
  import { SceneOverview } from './scene-overview.svelte';
  import { onMount, untrack } from 'svelte';
  import {
    scenesStart,
    scenesCancel,
    scenesView,
    type SceneView,
    type SceneSnapshot,
    type SceneDetail,
    type MarkerStatus,
  } from '../client';
  let {
    path,
    session,
    loaded,
    start,
    span,
    position,
    disabled,
    oncuts,
    onseek,
    padding = 0,
    duration = 0,
    onoverview = () => {},
    markerStatus = null,
    restored = null,
    shown = $bindable(true),
    autoScan = true,
    detail = 'standard',
    onstate = () => {},
    onfinish = () => {},
  }: {
    duration?: number;
    onoverview?: (cuts: number[], incomplete: boolean) => void;
    onfinish?: (message: string) => void;
    autoScan?: boolean;
    detail?: SceneDetail;
    onstate?: (state: {
      olderScan: boolean;
      canRescan: boolean;
      qualityKey: string;
      snapshot: SceneSnapshot | null;
      running: boolean;
      pending: boolean;
      previous: boolean;
      next: boolean;
    }) => void;
    padding?: number;
    markerStatus?: (MarkerStatus & { session: number }) | null;
    restored?: { session: number; generation: number } | null;
    shown?: boolean;
    path: string;
    session: number;
    loaded: boolean;
    start: number;
    span: number;
    position: number | null;
    disabled: boolean;
    oncuts: (cuts: number[]) => void;
    onseek: (seconds: number) => void;
  } = $props();
  const overview = new SceneOverview();
  $effect(() => {
    overview.configure(
      shown &&
        loaded &&
        duration > 0 &&
        view?.mode === 'visual' &&
        view.snapshot?.session === session
        ? {
            session,
            generation: view.generation,
            duration,
            revision: view.snapshot.revision,
            total: view.total,
            partial: view.partial,
          }
        : null,
    );
  });
  $effect(() =>
    onoverview(shown ? overview.cuts : [], shown && overview.incomplete),
  );
  let generation = $state<number | null>(null);
  let view = $state<SceneView | null>(null);
  let pending = $state(false);
  let error = $state.raw<{
    key: 'startFailed' | 'cancelFailed' | 'readFailed';
    detail: string;
  } | null>(null);
  let epoch = 0;
  let alive = true;
  let mediaKey = '';
  let restoredKey = '';
  let polling = false;
  let finishGeneration: number | null = null;
  let autoStarted = false;
  let publishedCuts: number[] | null = null;
  const t = $derived(interfaceText().getFixedT(null, 'scenes'));
  const phaseLabel = $derived(
    view?.phase === 'full'
      ? t('full')
      : view?.phase === 'verifying'
        ? t('checking')
        : t('finding'),
  );
  const percent = $derived(
    Math.floor(Math.max(0, Math.min(1, view?.progress ?? 0)) * 100),
  );
  const warning = $derived.by(() => {
    if (error) return t(error.key);
    const note = view?.note;
    switch (note?.kind) {
      case 'sourceInvalid':
      case 'rescanFailed':
      case 'rescanStopped':
      case 'stoppedForResync':
      case 'trackMismatch':
      case 'trackUnchecked':
        return t(note.kind);
    }
    if (view?.error) return t('scanFailed');
    if (!note) return '';
    return note.kind === 'unverified'
      ? t('unverified', { count: note.count })
      : t('unknownNote');
  });
  const summary = $derived(
    view
      ? [
          view.snapshot && t(view.snapshot.coverage),
          view.running
            ? view.phase === 'candidates'
              ? t('starting', { phase: phaseLabel })
              : t('progress', { phase: phaseLabel, percent })
            : '',
          view.mode === 'visual' ? t('changes', { count: view.total }) : '',
          view.truncated ? t('zoom') : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : '',
  );
  const message = $derived([warning, summary].filter(Boolean).join(' · '));
  const statusTitle = $derived(
    [message, error?.detail ?? view?.error].filter(Boolean).join('\n'),
  );
  $effect(() => {
    const key = `${session}:${loaded}:${path}`;
    if (mediaKey === key) return;
    mediaKey = key;
    restoredKey = '';
    finishGeneration = null;
    autoStarted = false;
    ++epoch;
    generation = null;
    view = null;
    pending = false;
    error = null;
    // Rust cancels/reaps the preceding job when media is opened/closed.
  });
  $effect(() => {
    const cuts = shown && view?.mode === 'visual' ? view.cuts : [];
    // Fresh status replies also contain fresh arrays. Publish the overlay only
    // when its values change, so idle scene polling does not redraw the canvas.
    if (
      publishedCuts?.length === cuts.length &&
      cuts.every((cut, index) => cut === publishedCuts![index])
    )
      return;
    publishedCuts = [...cuts];
    oncuts(publishedCuts);
  });
  $effect(() => {
    if (restored && restored.session === session && loaded) {
      // Parent media snapshots are replaced during playback polling. Adopt each
      // restored cache once, so those updates cannot rewind a newer scan job.
      const key = `${restored.session}:${restored.generation}`;
      if (restoredKey === key) return;
      restoredKey = key;
      error = null;
      finishGeneration = null;
      autoStarted = true;
      ++epoch;
      pending = false;
      generation = restored.generation;
      untrack(() => void poll());
    }
  });
  $effect(() => {
    if (!markerStatus || markerStatus.session !== session || !loaded) return;
    const { generation: markerGeneration, revision } = markerStatus;
    // A manual edit can be the first source of cuts. A subsequent detector
    // replacement owns its own generation; refreshing markers never rewinds it.
    untrack(() => {
      if (generation === null && revision > 0) generation = markerGeneration;
      void poll();
    });
  });
  $effect(() => {
    // Wait for the parent's open/restore transaction to finish. A completed
    // project cache suppresses automatic work; Cancel never triggers a restart.
    if (loaded && path && !disabled) {
      untrack(() => {
        if (!autoStarted && !(restored && restored.session === session)) {
          autoStarted = true;
          if (autoScan) void detect(true);
        }
      });
    }
  });
  $effect(() => {
    onstate({
      olderScan: !!view?.olderScan,
      canRescan: loaded && !disabled && !pending && !view?.running,
      qualityKey: sceneSnapshotKey(view?.snapshot),
      snapshot: view?.snapshot ?? null,
      running: !!view?.running,
      pending,
      previous: view?.previous != null,
      next: view?.next != null,
    });
  });
  export async function rescan() {
    if (!view?.running) await detect();
  }
  export async function cancel() {
    if (view?.running) await detect();
  }
  export function navigate(backwards: boolean) {
    const target = backwards ? view?.previous : view?.next;
    if (!disabled && target != null) onseek(target);
  }
  async function detect(automatic = false) {
    if (!loaded || !path || pending || disabled) return;
    const request = ++epoch;
    pending = true;
    error = null;
    const cancelling = !!view?.running;
    try {
      const next = cancelling
        ? await scenesCancel(session)
        : await scenesStart(path, session, 'visual', detail, automatic);
      if (alive && request === epoch) {
        generation = next;
        // Even a scan finished before the first poll gets one completion notice.
        finishGeneration = next;
        if (!cancelling && !automatic) shown = true;
      }
    } catch (e) {
      if (alive && request === epoch)
        error = {
          key: cancelling ? 'cancelFailed' : 'startFailed',
          detail: diagnosticDetail(e),
        };
    } finally {
      if (alive && request === epoch) {
        pending = false;
        void poll();
      }
    }
  }
  async function poll() {
    if (generation === null || polling || pending) return;
    polling = true;
    const request = epoch;
    try {
      const next = await scenesView(
        generation,
        Math.max(0, start - padding),
        start + span + padding,
        position ?? 0,
      );
      if (alive && request === epoch) {
        view = next;
        if (next.running) {
          finishGeneration = next.generation;
        } else if (finishGeneration === next.generation) {
          finishGeneration = null;
          if (next.mode === 'visual')
            onfinish(next.olderScan ? `${message} · ${t('older')}` : message);
        }
      }
    } catch (e) {
      if (alive && request === epoch) {
        error = { key: 'readFailed', detail: diagnosticDetail(e) };
        generation = null;
        view = null;
      }
    } finally {
      polling = false;
    }
  }
  onMount(() => {
    const timer = setInterval(() => void poll(), 150);
    return () => {
      overview.dispose();
      alive = false;
      ++epoch;
      clearInterval(timer);
    };
  });
</script>

{#if view?.running || error || view?.error || view?.truncated || view?.partial || view?.note || view?.olderScan || (view?.mode === 'visual' && view.total === 0)}
  <div class="scenes" aria-label={t('detection')}>
    {#if view?.running}
      <progress
        aria-label={phaseLabel}
        max="1"
        value={view.phase === 'candidates' ? undefined : view.progress}
      ></progress>
    {/if}
    <span class="status" role="status" title={statusTitle}
      >{warning || summary}</span
    >
    {#if view?.olderScan}
      <span>{t('older')}</span>
      <button disabled={disabled || pending} onclick={rescan}
        >{t('rescan')}</button
      >
    {/if}
  </div>
{/if}

<style>
  .scenes {
    /* The progress indicator shares the status width so the zoom controls
       stay on the same row when a scan starts or stops. */
    width: 22rem;
    max-width: 100%;
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    font-size: 11px;
  }
  progress {
    width: 3rem;
    height: 8px;
    flex-shrink: 0;
    accent-color: var(--cut);
  }
  .status {
    flex: 1;
    min-width: 0;
    line-height: 1.15;
    height: 2.3em;
    align-content: center;
    overflow: hidden;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
</style>
