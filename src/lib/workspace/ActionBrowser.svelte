<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { onMount } from 'svelte';
  import Kbd from '../ui/Kbd.svelte';
  import {
    actionsFor,
    matchingActions,
    platformKey,
    unavailable,
    type ActionId,
    type ActionContext,
    type ActionGroup,
  } from './action-registry';
  import type { Cue, ShortcutPreferences } from '../client';
  let {
    mode,
    group = null,
    shortcuts,
    context,
    cues,
    onaction,
    oncue,
    onclose,
  }: {
    mode: 'commands' | 'shortcuts' | 'actionMenu';
    group?: ActionGroup | null;
    shortcuts?: ShortcutPreferences;
    context: ActionContext;
    cues: Cue[];
    onaction: (id: ActionId) => Promise<void>;
    oncue: (id: number) => Promise<void>;
    onclose: () => Promise<void>;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'shortcuts'));
  let dialog: HTMLDialogElement;
  let input: HTMLInputElement;
  let query = $state('');
  let pending = $state(false);
  const mac = navigator.platform.startsWith('Mac');
  const search = $derived(query.trim().toLocaleLowerCase());
  const commands = $derived(actionsFor(interfaceText(), shortcuts));
  const filtered = $derived(matchingActions(commands, query, group));
  const menu = $derived(interfaceText().getFixedT(null, 'menus'));
  const groups = $derived([...new Set(filtered.map((action) => action.group))]);
  const matches = $derived(
    mode === 'commands' && search
      ? cues
          .flatMap((cue, index) =>
            (
              search.startsWith('#')
                ? String(index + 1) === search.slice(1)
                : cue.text.toLocaleLowerCase().includes(search)
            )
              ? [{ cue, number: index + 1 }]
              : [],
          )
          .slice(0, 50)
      : [],
  );
  const title = $derived(
    mode === 'shortcuts'
      ? t('sheet')
      : mode === 'actionMenu'
        ? group
          ? menu(group)
          : t('commands')
        : t('palette'),
  );
  async function run(operation: () => Promise<void>) {
    if (pending) return;
    pending = true;
    try {
      await operation();
    } finally {
      pending = false;
    }
  }
  function keydown(event: KeyboardEvent) {
    if (
      event.key !== 'ArrowDown' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'Enter'
    )
      return;
    const buttons = [
      ...dialog.querySelectorAll<HTMLButtonElement>(
        '[data-result]:not(:disabled)',
      ),
    ];
    if (!buttons.length) return;
    const current = buttons.indexOf(
      document.activeElement as HTMLButtonElement,
    );
    if (event.key === 'Enter') {
      if (document.activeElement !== input) return;
      event.preventDefault();
      buttons[0]!.click();
    } else {
      event.preventDefault();
      buttons[
        (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) %
          buttons.length
      ]!.focus();
    }
  }
  onMount(() => {
    dialog.showModal();
    input.focus();
  });
</script>

<dialog
  bind:this={dialog}
  class:group-menu={!!group}
  aria-labelledby="action-browser-title"
  onkeydown={keydown}
  oncancel={(event) => {
    event.preventDefault();
    void run(onclose);
  }}
>
  <header>
    <h2 id="action-browser-title">{title}</h2>
    {#if shortcuts && mode === 'shortcuts'}<span>{t(shortcuts.preset)}</span
      >{/if}
    <button disabled={pending} onclick={() => void run(onclose)}
      >{t('close')}</button
    >
  </header>
  <input
    autocomplete="off"
    autocorrect="off"
    autocapitalize="off"
    spellcheck="false"
    bind:this={input}
    bind:value={query}
    aria-label={mode === 'shortcuts' ? t('search') : t('searchAll')}
    placeholder={mode === 'commands' ? t('hint') : t('searchActions')}
  />
  <div class="results">
    {#if matches.length}<h3>{t('cues')}</h3>
      {#each matches as { cue, number } (cue.id)}
        <button
          data-result
          disabled={pending}
          onclick={() => void run(() => oncue(cue.id))}
          ><span>#{number} · {cue.text}</span></button
        >
      {/each}{/if}
    {#each groups as group (group)}
      <h3>{menu(group as ActionGroup)}</h3>
      {#each filtered.filter((action) => action.group === group) as action (action.id)}
        {@const reason = unavailable(action.id, context, interfaceText())}
        {@const shortcut = mac
          ? (action.macShortcut ?? action.shortcut)
          : action.shortcut}
        {#if mode === 'shortcuts'}
          <div
            class="shortcut-row"
            data-action={action.id}
            aria-pressed={context.checks?.[action.id]}
          >
            <span>{action.label}</span><span class="bindings">
              {#if shortcuts}
                {#each shortcuts.bindings.filter((binding) => binding.action === action.id && platformKey(binding, mac)) as binding (binding.mode)}
                  <span
                    ><small>{t(binding.mode)}</small><Kbd
                      shortcut={platformKey(binding, mac)}
                    /></span
                  >
                {:else}<small>{t('unassigned')}</small>{/each}
              {:else}
                <Kbd {shortcut} />
                {#each action.alternateShortcuts as alternative (alternative)}<Kbd
                    shortcut={alternative}
                  />{/each}
                {#if !shortcut && !action.alternateShortcuts.length}<small
                    >{t('unassigned')}</small
                  >{/if}
              {/if}
            </span>
          </div>
        {:else}
          <button
            data-result
            data-action={action.id}
            aria-pressed={context.checks?.[action.id]}
            disabled={pending || !!reason}
            onclick={() => void run(() => onaction(action.id))}
            ><span
              >{#if context.checks?.[action.id]}<span
                  class="check"
                  aria-hidden="true">✓</span
                >{/if}{action.label}{#if reason}<small>{reason}</small
                >{/if}</span
            ><Kbd {shortcut} /></button
          >
        {/if}
      {/each}
    {/each}
    {#if !filtered.length && !matches.length}<p>
        {t('empty')}
      </p>{/if}
  </div>
  {#if mode === 'shortcuts'}<p class="note">
      {t('note')}
    </p>{/if}
</dialog>

<style>
  dialog {
    width: min(580px, calc(100vw - 40px));
    max-height: min(680px, calc(100vh - 48px));
    padding: 20px;
  }
  .group-menu {
    margin: 44px auto 0 12px;
    width: min(420px, calc(100vw - 24px));
    max-height: calc(100vh - 60px);
  }
  header,
  .shortcut-row,
  .results button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  header,
  .shortcut-row {
    flex-wrap: wrap;
    row-gap: 6px;
    overflow-wrap: anywhere;
  }
  .shortcut-row > span,
  .bindings > span {
    min-width: 0;
  }
  header {
    margin-bottom: 14px;
  }
  h2 {
    margin: 0;
    font-size: 18px;
  }
  input {
    width: 100%;
  }
  .results {
    max-height: min(460px, max(120px, calc(100dvh - 240px)));
    overflow: auto;
    margin-top: 12px;
  }
  h3 {
    font-size: 11px;
    color: var(--text-muted);
    text-transform: uppercase;
    margin: 14px 8px 4px;
  }
  .results button {
    white-space: normal;
    width: 100%;
    text-align: left;
    border-color: transparent;
    background: transparent;
    padding: 9px 8px;
  }
  .results button span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .check {
    color: var(--accent);
    margin-inline-end: 6px;
  }
  .results button:hover:not(:disabled),
  .results button:focus-visible {
    background: var(--surface-hover);
  }
  small {
    display: block;
    color: var(--text-muted);
    font-size: 11px;
  }
  .shortcut-row {
    padding: 7px 8px;
  }
  .bindings {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  @media (max-height: 480px) {
    dialog {
      padding: 8px;
      max-height: calc(100dvh - 20px);
    }
    header {
      margin-bottom: 6px;
    }
    .results {
      margin-top: 4px;
      max-height: none;
      overflow: visible;
    }
    h3 {
      margin-top: 6px;
    }
    header,
    .shortcut-row,
    .results button {
      column-gap: 8px;
    }
  }
  .note {
    color: var(--text-muted);
    font-size: 12px;
    margin-bottom: 0;
  }
</style>
