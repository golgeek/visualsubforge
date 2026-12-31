<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { onMount } from 'svelte';
  import type { WorkspaceLayout } from './workspace-layout.svelte';
  import { movePanel, panels, type Panel, type Move } from './arrangement';
  let {
    layout,
    projectPath,
    onclose,
    onsave,
  }: {
    layout: WorkspaceLayout;
    projectPath: string | null;
    onclose: () => Promise<void>;
    onsave: () => Promise<boolean>;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'layout'));
  function panelName(id: Panel) {
    return t(`panel_${id}`);
  }
  let dialog: HTMLDialogElement;
  let selected = $state<Panel>('waveform');
  let kind = $state<'swap' | 'before' | 'after' | 'beside'>('swap');
  let pending = $state(false);
  let error = $state('');
  let notice = $state('');
  let drag: {
    id: number;
    panel: Panel;
    x: number;
    y: number;
    moved: boolean;
  } | null = null;
  let destination = $state<Panel | null>(null);
  let suppressClick = false;
  function beginDrag(event: PointerEvent, panel: Panel) {
    if (pending || event.button !== 0) return;
    drag = {
      id: event.pointerId,
      panel,
      x: event.clientX,
      y: event.clientY,
      moved: false,
    };
    suppressClick = false;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }
  function moveDrag(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId) return;
    drag.moved ||=
      Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 4;
    if (!drag.moved) return;
    selected = drag.panel;
    const target = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-panel]');
    destination = (target?.dataset.panel as Panel) ?? null;
  }
  function endDrag(event: PointerEvent, cancel = false) {
    if (!drag || drag.id !== event.pointerId) return;
    moveDrag(event);
    const current = drag;
    const target = destination;
    drag = null;
    destination = null;
    suppressClick = current.moved;
    setTimeout(() => {
      suppressClick = false;
    }, 0);
    if (!cancel && current.moved && target && target !== current.panel)
      void move({ panel: current.panel, target, kind });
  }
  const shown = $derived(layout.arrangement.rows.flatMap((row) => row.panels));
  onMount(() => dialog.showModal());
  async function run(action: () => Promise<unknown>) {
    if (pending) return;
    pending = true;
    error = '';
    notice = '';
    try {
      await action();
    } catch (failure) {
      error = failure instanceof Error ? failure.message : String(failure);
    } finally {
      pending = false;
    }
  }
  function move(action: Move) {
    return run(() =>
      layout.arrange(
        movePanel($state.snapshot(layout.arrangement), action, interfaceText()),
      ),
    );
  }
  function resize(row: number, field: 'weight' | 'split', value: number) {
    if (
      !Number.isFinite(value) ||
      (field === 'split' && !Number.isInteger(value))
    )
      return;
    const next = structuredClone($state.snapshot(layout.arrangement));
    next.rows[row]![field] = value;
    void run(() => layout.arrange(next));
  }
</script>

<dialog
  bind:this={dialog}
  aria-label={t('title')}
  oncancel={(event) => {
    event.preventDefault();
    if (!pending) void onclose();
  }}
>
  <header>
    <h2>{t('title')}</h2>
    <button disabled={pending} onclick={() => void onclose()}>
      {t('done')}
    </button>
  </header>
  <p>
    {t('help')}
  </p>
  <div class="controls">
    <label>
      {t('panel')}
      <select bind:value={selected} disabled={pending}>
        {#each panels as panel (panel)}<option value={panel}>
            {panelName(panel)}
          </option>{/each}
      </select>
    </label>
    <label>
      {t('drop')}
      <select bind:value={kind} disabled={pending}>
        <option value="swap">{t('swap')}</option><option value="before">
          {t('before')}
        </option><option value="after">{t('after')}</option><option
          value="beside"
        >
          {t('beside')}
        </option>
      </select>
    </label>
    <button
      disabled={pending || !shown.includes(selected)}
      onclick={() => void move({ panel: selected, kind: 'hide' })}
    >
      {t('hide')}
    </button>
  </div>
  <div class="schematic" role="group" aria-label={t('slots')}>
    {#each layout.arrangement.rows as row, index (index)}
      <div class="row">
        <div class="tiles">
          {#each row.panels as panel (panel)}
            <button
              data-panel={panel}
              class={{ destination: destination === panel }}
              disabled={pending}
              aria-label={t('place', {
                source: panelName(selected),
                target: panelName(panel),
              })}
              onpointerdown={(event) => beginDrag(event, panel)}
              onpointermove={moveDrag}
              onpointerup={(event) => endDrag(event)}
              onpointercancel={(event) => endDrag(event, true)}
              onlostpointercapture={(event) => endDrag(event, true)}
              onclick={() => {
                if (!suppressClick)
                  void move({ panel: selected, target: panel, kind });
                suppressClick = false;
              }}
            >
              {panelName(panel)}
            </button>
          {/each}
        </div>
        <label>
          {t('height')}
          <input
            type="number"
            min="0"
            max="100"
            step="0.1"
            value={Math.round(row.weight * 10) / 10}
            disabled={pending}
            onchange={(event) => {
              if (event.currentTarget.validity.valid)
                resize(index, 'weight', event.currentTarget.valueAsNumber);
            }}
          />
        </label>
        {#if row.panels.length === 2}<label>
            {t('width')}
            <input
              type="number"
              min="20"
              max="80"
              value={row.split}
              disabled={pending}
              onchange={(event) => {
                if (event.currentTarget.validity.valid)
                  resize(index, 'split', event.currentTarget.valueAsNumber);
              }}
            />
          </label>{/if}
      </div>
    {/each}
  </div>
  <div class="hidden">
    <strong>
      {t('hidden')}
    </strong>{#each panels.filter((panel) => !shown.includes(panel)) as panel (panel)}<button
        disabled={pending}
        onpointerdown={(event) => beginDrag(event, panel)}
        onpointermove={moveDrag}
        onpointerup={(event) => endDrag(event)}
        onpointercancel={(event) => endDrag(event, true)}
        onlostpointercapture={(event) => endDrag(event, true)}
        onclick={() => (selected = panel)}
      >
        {panelName(panel)}
      </button>{/each}
  </div>
  <p class="hint">
    {t('hint')}
  </p>
  <label class="remember">
    <input
      type="checkbox"
      checked={layout.remembered}
      disabled={pending || !projectPath}
      onchange={(event) => {
        const value = event.currentTarget.checked;
        void run(() => layout.rememberForProject(value));
      }}
    />{t('remember')}
  </label>
  <div class="hint scope">
    {#if projectPath}
      <p class={{ reserved: !layout.remembered }}>{t('projectHint')}</p>
      <p class={{ reserved: layout.remembered }}>{t('userHint')}</p>
    {:else}
      <p>{t('noProject')}</p>
    {/if}
  </div>
  <div class="feedback">
    {#if error}<p role="alert">{error}</p>{/if}
    {#if notice}<p role="status">{notice}</p>{/if}
  </div>
  <footer>
    <button disabled={pending} onclick={() => void run(() => layout.reset())}>
      {t('reset')}
    </button><button
      disabled={pending || !projectPath}
      onclick={() =>
        void run(async () => {
          if (await onsave()) notice = t('saved');
        })}
    >
      {t('save')}
    </button>
  </footer>
</dialog>

<style>
  dialog {
    width: min(900px, calc(100vw - 32px));
    max-height: calc(100dvh - 32px);
    overflow: auto;
    scrollbar-gutter: stable;
    overflow-wrap: anywhere;
    padding: 20px;
    color: var(--text);
    background: var(--surface-panel);
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  header,
  footer,
  .controls,
  .hidden {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }
  button,
  select {
    min-width: 0;
    max-width: 100%;
  }
  button {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .scope {
    display: grid;
  }
  .scope p {
    grid-area: 1/1;
  }
  .reserved {
    visibility: hidden;
  }
  .feedback {
    min-height: 3lh;
  }
  .feedback p {
    margin: 0;
  }
  header {
    justify-content: space-between;
  }
  h2 {
    margin: 0;
    font-size: 18px;
  }
  p {
    color: var(--text-muted);
  }
  .hint {
    font-size: 12px;
  }
  [role='alert'] {
    color: var(--err);
  }
  label {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
  }
  .schematic {
    display: grid;
    gap: 6px;
    margin: 16px 0;
  }
  .row {
    display: flex;
    gap: 8px;
    padding: 8px;
    background: var(--surface-raised);
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
  }
  .tiles {
    min-width: 0;
    display: flex;
    flex: 1;
    gap: 6px;
  }
  .tiles button,
  .hidden button {
    touch-action: none;
  }
  .tiles button.destination {
    outline: 3px solid var(--accent);
  }
  .tiles button {
    flex: 1;
    min-height: 42px;
    background: var(--selection);
    border: 1px solid var(--accent);
  }
  input[type='number'] {
    width: 5.5em;
  }
  .hidden {
    margin: 12px 0;
  }
  footer {
    margin-top: 12px;
  }
  @media (max-width: 800px) {
    dialog {
      padding: 12px;
    }
    .controls,
    .controls label,
    footer {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
    }
    .row {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      align-items: end;
    }
    .row label {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
    }
    .row input[type='number'] {
      width: 100%;
      min-width: 0;
    }
    .tiles {
      grid-column: 1/-1;
    }
    .tiles button {
      padding-inline: 4px;
    }
    .controls select {
      width: 100%;
    }
  }
</style>
