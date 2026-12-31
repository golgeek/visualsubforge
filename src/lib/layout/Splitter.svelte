<script lang="ts">
  import { onDestroy } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  let {
    pane,
    value,
    onchange,
    onstart,
    onend,
    divider,
    onreset,
  }: {
    pane: 'waveform' | 'preview' | 'editor' | 'review';
    divider?: { width: number; min: number; max: number; placement: string };
    onreset?: () => void;
    value: number;
    onstart?: () => void;
    onend?: () => void;
    onchange: (value: number) => void;
  } = $props();
  const vertical = $derived(pane === 'waveform' || pane === 'review');
  const t = $derived(interfaceText().getFixedT(null, 'layout'));
  const label = $derived(t(`resize_${pane}`));
  let pointer: number | null = null;
  function end(e?: PointerEvent) {
    if (pointer !== null && (!e || pointer === e.pointerId)) {
      pointer = null;
      onend?.();
    }
  }
  onDestroy(() => end());
  let start = 0;
  let original = 0;
  let size = 1;
  function begin(e: PointerEvent) {
    if (pointer !== null || !e.isPrimary || e.button !== 0) return;
    // Resizing must not start WebKit's text-selection/HTML drag operation.
    e.preventDefault();
    const element = e.currentTarget as HTMLButtonElement;
    // Do not commit a cue draft just to move the Review divider.
    if (!divider) element.focus({ preventScroll: true });
    element.setPointerCapture(e.pointerId);
    pointer = e.pointerId;
    onstart?.();
    start = vertical ? e.clientX : e.clientY;
    original = value;
    const rect = element.parentElement!.getBoundingClientRect();
    size = divider?.width ?? (vertical ? rect.width : rect.height);
  }
  function move(e: PointerEvent) {
    if (!(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId))
      return;
    onchange(
      original + (((vertical ? e.clientX : e.clientY) - start) / size) * 100,
    );
  }
</script>

<button
  class={['splitter', { vertical }]}
  data-splitter={pane}
  aria-label={label}
  style={divider?.placement}
  role={divider ? 'separator' : undefined}
  aria-valuenow={divider ? value : undefined}
  aria-valuemin={divider?.min}
  aria-valuemax={divider?.max}
  aria-orientation={divider ? 'vertical' : undefined}
  title={t(divider ? 'resetHint' : 'resizeHint', { label })}
  ondblclick={onreset}
  onpointerdown={begin}
  onpointermove={move}
  onpointerup={end}
  onpointercancel={end}
  onlostpointercapture={end}
  onkeydown={(e) => {
    if (e.key === 'Home' && onreset) {
      e.preventDefault();
      onreset();
      return;
    }
    if (['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      onchange(value + (['ArrowLeft', 'ArrowUp'].includes(e.key) ? -2 : 2));
    }
  }}
></button>

<style>
  .splitter {
    border: 0;
    padding: 0;
    background: var(--line);
    cursor: row-resize;
    touch-action: none;
    user-select: none;
    min-width: 6px;
    min-height: 6px;
    border-radius: 0;
    z-index: 3;
    flex: none;
  }
  .vertical {
    cursor: col-resize;
  }
  .splitter:hover,
  .splitter:focus-visible {
    background: var(--accent);
    outline: none;
  }
</style>
