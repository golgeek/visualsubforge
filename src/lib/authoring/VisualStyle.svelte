<script lang="ts">
  import type { StyleForm, DocumentSnapshot } from '../client';
  import { interfaceText } from '../i18n/interface.svelte';
  import { formatTime } from '../timeline/timeline';
  import { styleCaption } from './style-session.svelte';
  import { parseColor, encodeColor, usage, anchors } from './style-properties';
  import AlignmentGrid from './AlignmentGrid.svelte';
  import FontFamily from './FontFamily.svelte';

  import ShotReview from './ShotReview.svelte';
  let {
    frames,
    fields,
    doc,
    styleName,
    disabled,
    change,
  }: {
    frames: import('./style-properties').StyleFrames | null;
    fields: StyleForm['fields'];
    doc: DocumentSnapshot;
    styleName: string | null;
    disabled: boolean;
    change: (name: string, value: string) => void;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'styles'));
  const ssa = $derived(doc.format?.name.toLowerCase() === 'ssa');
  const references = $derived(usage(doc.cues, styleName));
  const field = (name: string) =>
    fields.find((f) => f.name.toLowerCase() === name);
  const value = (name: string) => field(name)?.value ?? '';
  const enabled = (name: string) => !disabled && !!field(name)?.editable;
  const number = (name: string, max: number) =>
    Math.min(max, Math.max(0, Number(value(name)) || 0));
  const face = $derived(value('fontname'));
  const primary = $derived(parseColor(value('primarycolour')));
  const outline = $derived(
    parseColor(value(ssa ? 'backcolour' : 'outlinecolour')),
  );
  const shadow = $derived(parseColor(value('backcolour')));
  const alpha = $derived(
    ssa ? 255 - number('alphalevel', 255) : (primary?.opacity ?? 255),
  );
  const position = $derived(
    anchors.findIndex(
      (a) => (ssa ? a.ssa : a.ass) === Number(value('alignment')),
    ),
  );
  let expanded = $state(false);
  let picked = $state(0);
  const example = $derived(references.samples[picked] ?? references.samples[0]);
  const sample = $derived(
    example?.text.replace(/\{[^{}]*\}/g, '').replaceAll('\\N', ' ') ||
      t('example'),
  );
  const emphasis = ['bold', 'italic', 'underline', 'strikeout'];
  const numbers = ['outline', 'shadow', 'marginl', 'marginr', 'marginv'];
  const colors = $derived([
    'primarycolour',
    'secondarycolour',
    ssa ? 'tertiarycolour' : 'outlinecolour',
    'backcolour',
  ]);
  function updateColor(name: string, rgb: string, opacity: number) {
    const encoded = encodeColor(rgb, opacity, ssa);
    if (encoded !== null) change(name, encoded);
  }
  function label(name: string) {
    switch (name) {
      case 'primarycolour':
        return t('visual_primarycolour');
      case 'secondarycolour':
        return t('visual_secondarycolour');
      case 'tertiarycolour':
        return t('visual_tertiarycolour');
      case 'outlinecolour':
        return t('visual_outlinecolour');
      case 'backcolour':
        return t('visual_backcolour');
      case 'marginl':
        return t('visual_marginl');
      case 'marginr':
        return t('visual_marginr');
      case 'marginv':
        return t('visual_marginv');
      case 'strikeout':
        return t('visual_strikeout');
      default:
        return styleCaption(name);
    }
  }
  function toggle(name: string) {
    return !!Number(value(name));
  }
</script>

<section aria-label={t('visual')}>
  <strong>
    {styleName === null
      ? t('unassigned')
      : t('scope', { name: styleName, total: references.total })}
  </strong>
  {#snippet swatch(onFrame: boolean)}
    <div
      class={['sample', { onFrame }]}
      aria-label={t('sample')}
      role="img"
      style:justify-items={['start', 'center', 'end'][
        (position < 0 ? 7 : position) % 3
      ]}
      style:align-items={['start', 'center', 'end'][
        Math.floor((position < 0 ? 7 : position) / 3)
      ]}
    >
      <span
        style:font-family={['serif', 'monospace', 'sans-serif'].includes(face)
          ? face
          : '"' + CSS.escape(face) + '", sans-serif'}
        style:font-size={Math.max(8, number('fontsize', 72)) + 'px'}
        style:font-weight={toggle('bold') ? 'bold' : 'normal'}
        style:font-style={toggle('italic') ? 'italic' : 'normal'}
        style:text-decoration={[
          toggle('underline') ? 'underline' : '',
          toggle('strikeout') ? 'line-through' : '',
        ]
          .join(' ')
          .trim() || 'none'}
        style:color={primary?.rgb ?? '#ffffff'}
        style:opacity={alpha / 255}
        style:-webkit-text-stroke={number('outline', 6) +
          'px ' +
          (outline?.rgb ?? '#000000')}
        style:text-shadow={number('shadow', 12) +
          'px ' +
          number('shadow', 12) +
          'px ' +
          (shadow?.rgb ?? '#000000')}
      >
        {sample}
      </span>
    </div>
  {/snippet}
  {@render swatch(false)}
  <small>
    {t('approximate')}
    {t('overrides', { total: references.overrides })}
  </small>
  <div class="form">
    <div>
      <FontFamily
        value={face}
        disabled={!enabled('fontname')}
        onchange={(v) => change('fontname', v)}
      />
    </div>
    <div>
      <label>
        {t('size')}<input
          type="number"
          step="any"
          min="0.01"
          max="1000"
          disabled={!enabled('fontsize')}
          value={value('fontsize')}
          oninput={(e) => change('fontsize', e.currentTarget.value)}
        />
      </label>
      <div class="toggles">
        {#each emphasis as name (name)}
          <button
            type="button"
            disabled={!enabled(name)}
            aria-pressed={toggle(name)}
            onclick={() => change(name, toggle(name) ? '0' : '-1')}
          >
            {label(name)}
          </button>
        {/each}
      </div>
    </div>
    <div>
      {#each colors as name (name)}
        {const color = $derived(parseColor(value(name)))}
        <div class="color">
          <label>
            {label(name)}<input
              type="color"
              value={color?.rgb ?? '#000000'}
              disabled={!enabled(name) || !color}
              oninput={(e) =>
                updateColor(name, e.currentTarget.value, color?.opacity ?? 255)}
            />
          </label>
          {#if !ssa}
            <input
              aria-label={t('opacityOf', { name: label(name) })}
              title={t('opacity')}
              type="number"
              min="0"
              max="255"
              value={color?.opacity}
              disabled={!enabled(name) || !color}
              onchange={(e) => {
                if (
                  color &&
                  e.currentTarget.value !== '' &&
                  e.currentTarget.validity.valid
                )
                  updateColor(name, color.rgb, e.currentTarget.valueAsNumber);
                else e.currentTarget.value = String(color?.opacity ?? '');
              }}
            />
          {/if}
        </div>
      {/each}
      {#if ssa}
        <label>
          {t('opacity')}<input
            type="number"
            min="0"
            max="255"
            disabled={!enabled('alphalevel')}
            value={alpha}
            onchange={(e) => {
              if (
                e.currentTarget.value !== '' &&
                e.currentTarget.validity.valid
              )
                change(
                  'alphalevel',
                  String(255 - e.currentTarget.valueAsNumber),
                );
              else e.currentTarget.value = String(alpha);
            }}
          />
        </label>
      {/if}
      <small>{ssa ? t('ssaHelp') : t('opacity')}</small>
    </div>
    <div class="alignment">
      <AlignmentGrid
        {ssa}
        value={Number(value('alignment'))}
        disabled={!enabled('alignment')}
        onchange={(n) => change('alignment', String(n))}
      />
      <div>
        {#each numbers as name (name)}
          <label>
            {label(name)}
            <input
              type="number"
              step={name.startsWith('margin') ? 1 : 'any'}
              min="0"
              max={name.startsWith('margin') ? 99999 : 1000}
              value={value(name)}
              disabled={!enabled(name)}
              oninput={(e) => change(name, e.currentTarget.value)}
            />
          </label>
        {/each}
      </div>
    </div>
  </div>
  {#if references.samples.length}
    <details bind:open={expanded}>
      <summary>{t('examples')}</summary>
      {#each references.samples as cue, i (cue.index)}
        <p>
          <button aria-pressed={cue === example} onclick={() => (picked = i)}>
            #{cue.index + 1} · {formatTime(cue.startMs)}
          </button>
          {cue.text}
        </p>
      {/each}
      {#if expanded && frames && example}
        <ShotReview
          {...frames}
          start={example.startMs}
          end={doc.cues[example.index]!.endMs}
          cuts={[]}
        >
          {#snippet overlay()}{@render swatch(true)}{/snippet}
        </ShotReview>
        <small>{t('approximate')}</small>
      {/if}
    </details>
  {/if}
</section>

<style>
  section {
    margin: 12px 0;
    display: grid;
    gap: 8px;
    grid-template-columns: minmax(0, 1fr);
  }
  .sample {
    background: linear-gradient(
      155deg,
      #36536c,
      #1b3140 50%,
      #122534 50%,
      #0a1c2b
    );
    height: 124px;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    padding: 12px;
    border-radius: 5px;
    overflow: hidden;
  }
  .sample.onFrame {
    background: transparent;
    height: 100%;
  }
  details button[aria-pressed='true'] {
    border-color: var(--accent);
  }
  .sample span {
    paint-order: stroke fill;
    white-space: nowrap;
    line-height: 1.35;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  small {
    color: var(--text-muted);
    display: block;
  }
  .form {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
    gap: 12px;
  }
  label,
  .color,
  .toggles,
  .alignment {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  label {
    overflow-wrap: anywhere;
    flex: 1;
    justify-content: space-between;
    min-width: 0;
  }
  .color,
  label {
    margin-block: 3px;
  }
  .toggles,
  .alignment {
    flex-wrap: wrap;
    margin-top: 6px;
  }
  .alignment > div {
    flex: 1 1 124px;
  }
  button {
    white-space: normal;
    overflow-wrap: anywhere;
    max-width: 100%;
    font-size: 12px;
  }
  button[aria-pressed='true'] {
    background: var(--accent-soft);
    color: var(--accent-text);
    border-color: var(--accent);
  }
  input[type='number'] {
    flex: 0 0 5.25em;
    width: 5.25em;
    min-width: 0;
  }
  input[type='color'] {
    width: 38px;
    height: 29px;
    padding: 2px;
    flex-shrink: 0;
  }
  summary {
    cursor: pointer;
  }
</style>
