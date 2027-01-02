<script lang="ts">
  import type { DocumentSnapshot, TextFormat } from '../client';
  import { srtEditing } from './extended-srt';
  import { interfaceText } from '../i18n/interface.svelte';

  let {
    disabled,
    doc,
    text,
    format,
  }: {
    disabled: boolean;
    doc: DocumentSnapshot;
    text: string;
    format: (style: TextFormat) => Promise<void>;
  } = $props();
  const id = $props.id();
  const t = $derived(interfaceText().getFixedT(null, 'editor'));
  const colors = [
    ['lineWhite', [255, 255, 255]],
    ['lineYellow', [255, 255, 0]],
    ['lineCyan', [0, 255, 255]],
    ['lineGreen', [0, 255, 0]],
    ['lineMagenta', [255, 0, 255]],
    ['lineRed', [255, 0, 0]],
    ['lineBlue', [0, 0, 255]],
  ] as const;
  const mode = $derived(srtEditing(doc, text));
  let extended = $state(false);
  let palette: HTMLDivElement;
</script>

<button
  type="button"
  {disabled}
  popovertarget={id}
  onmousedown={(e) => e.preventDefault()}
  onclick={() => (extended = mode.extended)}
>
  {t('lineColor')} ▾
</button>
<div
  bind:this={palette}
  {id}
  popover="auto"
  role="group"
  aria-label={t('lineColor')}
>
  <strong>{t('lineColor')}</strong>
  <p>{t('lineColorHint')}</p>
  {#if mode.prompt}
    <label>
      <input type="checkbox" bind:checked={extended} />
      {t('lineColorExtended')}
    </label>
  {/if}
  <div class="swatches">
    {#each colors as [name, rgb] (name)}
      <button
        type="button"
        disabled={disabled || (mode.prompt && !extended)}
        onclick={() => {
          palette.hidePopover();
          void format({ lineColor: { rgb: [...rgb], extended } });
        }}
      >
        <span
          aria-hidden="true"
          style:background-color={`rgb(${rgb.join(',')})`}
        ></span>
        {t(name)}
      </button>
    {/each}
  </div>
</div>

<style>
  [popover] {
    width: min(22rem, 95vw);
    max-height: 95vh;
    padding: 1rem;
    color: var(--text);
    background: var(--surface-raised);
    border: 1px solid var(--line);
    border-radius: 6px;
  }
  p {
    margin: 0.5em 0;
  }
  label {
    display: flex;
    align-items: start;
    gap: 0.5em;
  }
  .swatches {
    margin-top: 0.75em;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(8em, 1fr));
    gap: 0.4em;
  }
  .swatches button {
    display: flex;
    align-items: center;
    gap: 0.5em;
  }
  span {
    width: 1em;
    height: 1em;
    border-radius: 50%;
    border: 1px solid var(--line);
  }
</style>
