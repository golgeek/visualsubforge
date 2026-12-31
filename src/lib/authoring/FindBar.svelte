<script lang="ts">
  import { tick } from 'svelte';
  import { TextSession } from './text-session.svelte';
  import { FindResults, type FindMatch } from './find-results';
  import { interfaceText } from '../i18n/interface.svelte';
  import { errorMessage } from '../ui/error-message';
  import { settled } from '../ui/settled.svelte';
  import type { Workspace } from '../workspace/workspace.svelte';
  import type { WorkspaceDialogsState } from '../dialogs/workspace-dialogs.svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import type { CueNavigation } from '../cues/cue-navigation.svelte';

  let {
    workspace,
    dialogs,
    subtitles,
    navigation,
    editor,
    playing,
  }: {
    workspace: Workspace;
    dialogs: WorkspaceDialogsState;
    subtitles: DocumentSession;
    navigation: CueNavigation;
    playing: boolean;
    editor: HTMLTextAreaElement | undefined;
  } = $props();

  const t = $derived(interfaceText().getFixedT(null, 'find'));
  let field: HTMLInputElement;
  const dirty = $derived(subtitles.dirty);
  const revision = $derived(subtitles.snapshot.revision);
  const empty = $derived(!subtitles.snapshot.cues.length);
  const suspended = $derived(
    ['text', 'fonts', 'conversion', 'styles', 'settings'].includes(
      dialogs.modal.identity ?? '',
    ),
  );
  const inputs = $derived(dialogs.findInputs);
  const queryKey = $derived(JSON.stringify(inputs));
  let anchor = $state.raw<FindMatch | null>(null);
  let total = $state<number | null>(null);
  let error = $state('');
  let searching = $state(false);
  const progress = settled(() => searching);
  const active = $derived(
    anchor &&
      anchor.revision === subtitles.snapshot.revision &&
      anchor.cueId === subtitles.selected &&
      !subtitles.dirty
      ? anchor
      : null,
  );
  const status = $derived.by(() => {
    if (subtitles.editError) return t('draft');
    if (error) return t('failed');
    if (progress.showUpdating) return t('searching');
    if (total === null) return '';
    if (!total) return t('none');
    return active
      ? t('position', { position: active.position + 1, total })
      : t('matches', { count: total });
  });

  $effect(() => {
    if (!dialogs.findFocus) return;
    field.focus();
    field.select();
  });

  // Inputs reset the cursor and count. An accepted edit keeps the cue as a landmark
  // until the next step can resolve the new caret against fresh matches.
  $effect(() => {
    void queryKey;
    total = null;
    moving = null;
    anchor = null;
  });

  $effect(() => {
    dialogs.findMatch = active;
    return () => {
      dialogs.findMatch = null;
    };
  });

  let moving: object | null = null;
  let start: (() => Promise<FindResults | null>) | null = null;
  $effect(() => {
    const { query, caseSensitive } = inputs;
    void revision;
    error = '';
    if (!query || empty) {
      total = null;
      return;
    }
    // Text Tools and the other authoring dialogs use this same Rust worker.
    if (suspended || dirty || !subtitles.stateConfirmed) return;
    const session = new TextSession(subtitles);
    session.query = query;
    session.caseSensitive = caseSensitive;
    let request: Promise<FindResults | null> | undefined;
    let retired = false;
    async function run() {
      searching = true;
      error = '';
      try {
        await session.start();
        while (!retired && session.running) {
          await new Promise((resolve) => setTimeout(resolve, 32));
          if (!retired) await session.poll();
        }
        if (retired) return null;
        if (session.view?.phase !== 'reviewing' || !session.current)
          throw new Error(session.detail || session.error || t('changed'));
        total = session.view.matches;
        return new FindResults(session);
      } catch (failure) {
        if (!retired) {
          error = errorMessage(failure);
          request = undefined;
        }
        return null;
      } finally {
        if (!retired) searching = false;
      }
    }
    // Enter flushes the debounce and joins any search already in flight.
    const timer = setTimeout(() => void start?.(), 160);
    start = () => {
      clearTimeout(timer);
      if (session.error) request = undefined;
      return (request ??= run());
    };
    return () => {
      clearTimeout(timer);
      retired = true;
      start = null;
      searching = false;
      session.dispose();
    };
  });

  async function step(previous: boolean, edit: boolean) {
    if (moving || !workspace.canAct || !inputs.query) return;
    const ticket = {};
    moving = ticket;
    const intent = queryKey;
    const wanted = () =>
      ticket === moving && field?.isConnected && queryKey === intent;
    const focus = document.activeElement;
    try {
      if (
        subtitles.editError ||
        !(await subtitles.apply().catch(() => false))
      ) {
        if (wanted() && document.activeElement === focus && subtitles.dirty)
          await navigation.focusDraftField();
        return;
      }
      await tick();
      const search = start;
      const version = revision;
      const current = () =>
        search === start &&
        workspace.canAct &&
        wanted() &&
        document.activeElement === focus &&
        revision === version &&
        !subtitles.dirty;
      if (!search || !current()) return;
      const results = await search();
      if (!results || !total || !current()) return;
      let position = previous ? -1 : 0;
      if (active) position = active.position + (previous ? -1 : 1);
      else if (anchor && editor && subtitles.selected !== null) {
        const index = subtitles.snapshot.cues.findIndex(
          (cue) => cue.id === subtitles.selected,
        );
        // A manual selection starts a fresh pass at that cue's nearest edge.
        const sameCue = anchor.cueId === subtitles.selected;
        const caret = previous
          ? sameCue
            ? editor.selectionStart
            : editor.value.length
          : sameCue
            ? editor.selectionEnd
            : 0;
        position = await results.insertion(index, caret);
        if (previous) position--;
      }
      const match = await results.at(position);
      if (!current()) return;
      // Inspecting a match frames the cue without seeking or changing a loop.
      if (active?.cueId === match.cueId) await navigation.revealSelection();
      else {
        if (playing) navigation.suspendFollowing();
        if (
          !(await navigation.selectCue(
            match.cueId,
            'replace',
            subtitles.snapshot,
            'inspect',
          ))
        )
          return;
        await tick();
      }
      if (!current() || !editor || subtitles.selected !== match.cueId) return;
      anchor = match;
      if (edit) editor.focus();
      editor.setSelectionRange(match.start, match.end);
    } catch (failure) {
      if (wanted()) error = errorMessage(failure);
    } finally {
      if (moving === ticket) moving = null;
    }
  }

  function keydown(event: KeyboardEvent) {
    if (event.defaultPrevented) return;
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey)
      return;
    if (event.key === 'Escape') {
      event.preventDefault();
      dialogs.closeFind();
    } else if (event.key === 'Enter' && event.target === field) {
      event.preventDefault();
      void step(event.shiftKey, false);
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape is scoped to the controls inside this search region.) -->
<div class="find-bar" role="search" aria-label={t('title')} onkeydown={keydown}>
  <div class="query">
    <label>
      <span class="full">{t('label')}</span><input
        bind:this={field}
        aria-label={t('field')}
        autocomplete="off"
        autocorrect="off"
        autocapitalize="off"
        spellcheck="false"
        bind:value={inputs.query}
      />
    </label>
    <span
      role="status"
      class={{ failed: !!error || !!subtitles.editError }}
      title={error || subtitles.editError || status || undefined}
    >
      {status}
    </span>
  </div>
  <button
    aria-label={t('previous')}
    title={t('previousKey')}
    disabled={!inputs.query}
    onclick={() => void step(true, true)}
  >
    ↑
  </button>
  <button
    aria-label={t('next')}
    title={t('nextKey')}
    disabled={!inputs.query}
    onclick={() => void step(false, true)}
  >
    ↓
  </button>
  <label title={t('matchCase')}>
    <input
      type="checkbox"
      aria-label={t('matchCase')}
      bind:checked={inputs.caseSensitive}
    /><span class="full">{t('matchCase')}</span><span
      class="short"
      aria-hidden="true"
    >
      Aa
    </span>
  </label>
  <button onclick={() => void dialogs.openText('replace')}>
    {t('replace')}
  </button>
  <button
    aria-label={t('close')}
    title={t('closeKey')}
    onclick={() => dialogs.closeFind()}
  >
    ×
  </button>
</div>

<style>
  .find-bar {
    display: flex;
    align-items: center;
    flex: none;
    gap: 6px;
    padding: 4px 8px;
    font-size: 12px;
    background: var(--surface-raised);
    border-block: 1px solid var(--line);
    white-space: nowrap;
    overflow-x: auto;
  }
  label {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .query {
    display: flex;
    flex: 1 1 480px;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 580px;
  }
  .query label {
    min-width: 120px;
    flex: 1 1 250px;
    max-width: 380px;
    font-weight: 600;
  }
  .query input {
    min-width: 0;
    flex: 1;
    padding: 2px 6px;
  }
  [role='status'] {
    min-width: 0;
    flex: 0 0 min(56%, 20ch);
    overflow: hidden;
    text-overflow: ellipsis;
    /* A fresh query clears the count before the delayed progress appears. */
    min-height: 1lh;
    line-height: 1.4;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  [role='status'].failed {
    color: var(--err);
  }
  button {
    padding: 2px 7px;
  }
  button[aria-label] {
    font-size: 15px;
    line-height: 17px;
  }
  .short {
    display: none;
  }
  @container cue-table (max-width: 840px) {
    .find-bar {
      gap: 3px;
      padding-inline: 5px;
      font-size: 11px;
    }
    .query label {
      min-width: 60px;
    }
    .short {
      display: inline;
    }
    .full {
      display: none;
    }

    button {
      padding-inline: 4px;
      font-size: 11px;
    }
    label {
      gap: 2px;
    }
  }
  @container cue-table (max-width: 610px) {
    .find-bar {
      flex-wrap: wrap;
    }
    .query {
      flex: 0 0 100%;
    }
    .query label {
      max-width: none;
    }
    button:last-child {
      margin-inline-start: auto;
    }
  }
</style>
