<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import {
    textSelection,
    type SelectionProperty,
    type SelectionView,
  } from '../client';
  import type { DocumentSession } from '../document/document-session.svelte';
  import FontFamily from './FontFamily.svelte';

  let {
    subtitles,
    editor,
    onclose,
  }: {
    subtitles: DocumentSession;
    editor: HTMLTextAreaElement;
    onclose: () => Promise<void>;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'styles'));
  const original = untrack(() => ({
    doc: subtitles.snapshot,
    text: subtitles.text,
    style: subtitles.style,
    id: subtitles.cue!.id,
    start: editor.selectionStart,
    end: editor.selectionEnd,
  }));
  const context = {
    generation: original.doc.generation,
    revision: original.doc.revision,
    cueId: original.id,
    styleName: original.style,
  };
  const ass = original.doc.format?.name === 'ass';
  const stale = $derived(
    subtitles.snapshot !== original.doc ||
      subtitles.cue?.id !== original.id ||
      subtitles.style !== original.style ||
      subtitles.text !== original.text,
  );
  const properties: SelectionProperty[] = ass
    ? ['font', 'size', 'fill', 'opacity']
    : ['font', 'size', 'fill'];
  const labels = $derived({
    font: t('family'),
    size: t('size'),
    fill: t('visual_primarycolour'),
    opacity: t('selectionOpacity'),
  });
  let dialog: HTMLDialogElement;
  let visible: HTMLTextAreaElement;
  let source: HTMLTextAreaElement;
  let view = $state.raw<SelectionView | null>(null);
  let reading = $state('');
  let property = $state<SelectionProperty>('fill');
  let value = $state('');
  let problem = $state('');
  let busy = $state(false);
  let pending = $state(false);
  let serial = 0;
  let live = true;
  const disabled = $derived(!view || stale || pending || busy);
  const sample = $derived(view?.visible.slice(view.start, view.end) ?? '');
  function setting(key: SelectionProperty) {
    return (key === property ? value : view?.[key]) || null;
  }
  function choose(key: SelectionProperty) {
    property = key;
    value = view?.[key] ?? '';
  }
  function explain(error: unknown) {
    switch (error) {
      case 'Range':
        return t('selectionRange');
      case 'Protected':
        return t('selectionProtected');
      case 'UndefinedStyle':
        return t('selectionStyle');
      case 'InvalidValue':
        return t('selectionInvalid');
      case 'Limit':
        return t('selectionLimit');
      case 'stale':
        return t('selectionStale');
      default:
        return t('selectionError');
    }
  }
  async function inspect(start: number, end: number, fromVisible: boolean) {
    if (stale || busy) return;
    const token = ++serial;
    pending = true;
    problem = '';
    try {
      const latest = await textSelection(
        context,
        original.text,
        start,
        end,
        fromVisible,
        null,
      );
      if (!live || token !== serial || stale) return;
      view = latest;
      reading = latest.visible;
      choose(property);
      await tick();
      if (!live || token !== serial) return;
      if (
        !fromVisible &&
        (visible.selectionStart !== latest.start ||
          visible.selectionEnd !== latest.end)
      )
        visible.setSelectionRange(latest.start, latest.end);
      if (
        fromVisible &&
        (source.selectionStart !== latest.sourceStart ||
          source.selectionEnd !== latest.sourceEnd)
      )
        source.setSelectionRange(latest.sourceStart, latest.sourceEnd);
    } catch (error) {
      if (!live || token !== serial) return;
      view = null;
      problem = explain(error);
    } finally {
      if (live && token === serial) pending = false;
    }
  }
  // Read-only fields scroll instead of moving a collapsed caret in
  // some webviews. Step by grapheme and keep the keyboard anchor.
  function boundary(
    event: KeyboardEvent & { currentTarget: HTMLTextAreaElement },
  ) {
    if (
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      !['Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(event.key)
    )
      return;
    const area = event.currentTarget;
    const backward = area.selectionDirection === 'backward';
    const focus = backward ? area.selectionStart : area.selectionEnd;
    const anchor = backward ? area.selectionEnd : area.selectionStart;
    let at = 0;
    if (event.key === 'End') at = area.value.length;
    else if (event.key !== 'Home') {
      if (typeof Intl.Segmenter !== 'function') return;
      const left = event.key === 'ArrowLeft';
      const segments = new Intl.Segmenter(undefined, {
        granularity: 'grapheme',
      }).segment(area.value);
      const next = segments.containing(left ? focus - 1 : focus);
      at = next ? next.index + (left ? 0 : next.segment.length) : focus;
      if (!event.shiftKey && anchor !== focus)
        at = left ? area.selectionStart : area.selectionEnd;
    }
    event.preventDefault();
    if (event.shiftKey)
      area.setSelectionRange(
        Math.min(anchor, at),
        Math.max(anchor, at),
        at < anchor ? 'backward' : 'forward',
      );
    else area.setSelectionRange(at, at);
    selected(area);
  }
  function selected(area: HTMLTextAreaElement) {
    if (document.activeElement !== area || busy) return;
    const { selectionStart: start, selectionEnd: end } = area;
    const formatted = area === visible;
    if (
      view &&
      !pending &&
      (formatted
        ? view.start === start && view.end === end
        : view.sourceStart === start && view.sourceEnd === end)
    )
      return;
    if (start === end) {
      serial++;
      pending = false;
      view = null;
      problem = t('selectionRange');
      return;
    }
    void inspect(start, end, formatted);
  }
  async function close(result?: SelectionView['result']) {
    const target = editor;
    await onclose();
    if (!target.isConnected || subtitles.cue?.id !== original.id) return;
    target.focus({ preventScroll: true });
    if (result && subtitles.text === result.text)
      target.setSelectionRange(result.start, result.end);
    else if (subtitles.text === original.text)
      target.setSelectionRange(original.start, original.end);
  }
  async function apply(change: string | null) {
    if (disabled || !view) return;
    busy = true;
    problem = '';
    try {
      const { result } = await textSelection(
        context,
        original.text,
        view.start,
        view.end,
        true,
        [property, change],
      );
      if (!result || !live || stale) return;
      if (result.text !== original.text) {
        subtitles.text = result.text;
        if (!(await subtitles.apply(null))) {
          problem = t('selectionError');
          return;
        }
      }
      if (live) await close(result);
    } catch (error) {
      if (live) problem = explain(error);
    } finally {
      if (live) busy = false;
    }
  }
  onMount(() => {
    dialog.showModal();
    const whole = original.start === original.end;
    const start = whole ? 0 : original.start;
    const end = whole ? original.text.length : original.end;
    source.setSelectionRange(start, end);
    void inspect(start, end, false);
    return () => {
      live = false;
      serial++;
    };
  });
</script>

<dialog
  bind:this={dialog}
  aria-label={t('selectionTitle')}
  oncancel={(event) => {
    event.preventDefault();
    if (!busy) void close();
  }}
>
  <header>
    <h2>{t('selectionTitle')}</h2>
    <strong>{t('selectionScope', { name: original.style })}</strong>
  </header>
  <div class="content">
    <div class="views">
      <label>
        {t('selectionVisible')}<textarea
          bind:this={visible}
          readonly
          value={reading}
          onkeydown={boundary}
          onselect={() => selected(visible)}></textarea>
      </label>
      <label>
        {t('selectionSource')}<textarea
          bind:this={source}
          readonly
          value={original.text}
          onkeydown={boundary}
          onselect={() => selected(source)}></textarea>
      </label>
    </div>
    <div class="sample" role="img" aria-label={t('selectionPreview')}>
      <span
        style:font-family={setting('font')
          ? '"' + CSS.escape(setting('font')!) + '", sans-serif'
          : 'sans-serif'}
        style:font-size={Math.min(
          64,
          Math.max(8, Number(setting('size')) || 24),
        ) + 'px'}
        style:color={setting('fill') ?? '#ffffff'}
        style:opacity={Number(setting('opacity') ?? 255) / 255}
      >
        {sample}
      </span>
    </div>
    <div class="controls">
      <label>
        {t('selectionProperty')}
        <select
          {disabled}
          value={property}
          onchange={(e) => choose(e.currentTarget.value as SelectionProperty)}
        >
          {#each properties as item (item)}<option value={item}>
              {labels[item]}{view && view[item] === null
                ? ' · ' + t('selectionMixed')
                : ''}
            </option>{/each}
        </select>
      </label>
      <div>
        {#if property === 'font'}
          <FontFamily {value} {disabled} onchange={(v) => (value = v)} />
        {:else if property === 'fill'}
          <label>
            {labels.fill}
            <div class="fill">
              <input
                type="color"
                {disabled}
                value={value || '#ffffff'}
                oninput={(e) => (value = e.currentTarget.value)}
              />
              <input
                type="text"
                {disabled}
                aria-label={labels.fill + ' RGB'}
                maxlength="7"
                bind:value
                placeholder={t('selectionMixed')}
              />
            </div>
          </label>
        {:else}
          <label>
            {labels[property]}<input
              type="number"
              {disabled}
              min={property === 'size' ? 0.01 : 0}
              max={property === 'size' ? 1000 : 255}
              step={property === 'size' ? 'any' : 1}
              {value}
              placeholder={t('selectionMixed')}
              oninput={(e) => (value = e.currentTarget.value)}
            />
          </label>
        {/if}
      </div>
      <button {disabled} onclick={() => apply(null)}>
        {t('selectionClear')}
      </button>
    </div>
    <p role="status" class={{ problem: !!problem || stale }}>
      {stale && !busy ? t('selectionStale') : problem || t('selectionHint')}
    </p>
  </div>
  <footer>
    <button disabled={busy} onclick={() => close()}>
      {t('selectionCancel')}
    </button>
    <button
      class="apply"
      disabled={disabled || !value || value === view?.[property]}
      onclick={() => apply(value)}
    >
      {t('selectionApply')}
    </button>
  </footer>
</dialog>

<style>
  dialog {
    width: min(630px, 95vw);
    max-width: 95vw;
    height: min(480px, 94vh);
    max-height: 94vh;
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
  footer,
  .fill {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  header,
  footer {
    padding: 10px 14px;
    justify-content: space-between;
    border-bottom: 1px solid var(--line);
    overflow-wrap: anywhere;
    flex: none;
  }
  h2 {
    margin: 0;
    font-size: 16px;
  }
  strong {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 45%;
    color: var(--text-muted);
  }
  footer {
    border-top: 1px solid var(--line);
    border-bottom: 0;
  }
  .content {
    flex: 1;
    overflow: auto;
    padding: 14px;
    scrollbar-gutter: stable;
    container-type: inline-size;
  }
  .views,
  .controls {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  .controls {
    grid-template-columns: 1fr 1.15fr auto;
    align-items: start;
    min-height: 94px;
  }
  .controls > button {
    margin-top: 20px;
  }
  label {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  .controls > div,
  .fill,
  select,
  input {
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
  }
  input,
  select {
    height: 30px;
  }
  input[type='color'] {
    width: 44px;
    padding: 2px;
    flex-shrink: 0;
  }
  textarea {
    height: 74px;
    resize: none;
    box-sizing: border-box;
    width: 100%;
    font-size: 14px;
  }
  .sample {
    height: 88px;
    margin: 12px 0;
    border-radius: 6px;
    display: grid;
    place-items: center;
    grid-template-columns: minmax(0, 1fr);
    background: #162b40;
    overflow: hidden;
  }
  .sample span {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button {
    white-space: normal;
    overflow-wrap: anywhere;
    max-width: 100%;
  }
  button.apply {
    background: var(--accent);
    color: var(--accent-ink);
  }
  p {
    margin: 4px 0;
    color: var(--text-muted);
  }
  p.problem {
    color: var(--text);
  }
  @container (max-width:500px) {
    .views,
    .controls {
      grid-template-columns: minmax(0, 1fr);
    }
    .controls > button {
      margin-top: 0;
    }
    .controls > div {
      min-height: 92px;
    }
  }
</style>
