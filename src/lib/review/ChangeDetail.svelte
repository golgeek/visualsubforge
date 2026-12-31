<script lang="ts">
  import { defaultQualityProfile } from '../generated/quality-defaults';
  import { interfaceText } from '../i18n/interface.svelte';
  import { defaultPreferences, type ReviewChange } from '../client';
  import type { ReviewSession } from './review-session.svelte';
  import { checkKey, signedDelta, cueWords } from './presentation';
  import KindChip from './KindChip.svelte';
  import DiffText from './DiffText.svelte';
  import { formatTime } from '../timeline/timeline';
  let {
    change,
    review,
    editor = false,
  }: {
    change: ReviewChange;
    review?: ReviewSession | undefined;
    editor?: boolean;
  } = $props();
  const text = $derived(interfaceText());
  const t = $derived(text.getFixedT(null, 'changes'));
  const limit = $derived(
    review?.lineLimit() ?? defaultQualityProfile.rules.lines.maximumCharacters,
  );
  const number = $derived(
    new Intl.NumberFormat(text.language, { maximumFractionDigits: 1 }),
  );
  const display = $derived(review?.display ?? defaultPreferences.reviewDisplay);
  const row = $derived(review?.rowSummary(change));
  const band = $derived.by(() => {
    const change = row?.bandChange;
    if (!change || !display.speed) return null;
    const describe = (ratings: typeof change.original) =>
      ratings
        .map((r) => (r ? text.t(`measurements:${r}`) : t('unrated')))
        .join(' / ');
    return t('transition', {
      original: describe(change.original),
      revised: describe(change.revised),
    });
  });
  const deltas = $derived.by(() => {
    if (
      !change.timing_changed ||
      !change.original.length ||
      !change.revised.length
    )
      return [];
    const span = (side: ReviewChange['original']) => [
      Math.min(...side.map((q) => q.start_ms)),
      Math.max(...side.map((q) => q.end_ms)),
    ];
    const a = span(change.original),
      b = span(change.revised);
    return (['in', 'out'] as const).flatMap((name, i) =>
      b[i] !== a[i] ? [t(name, { delta: signedDelta(b[i]! - a[i]!) })] : [],
    );
  });
</script>

<div class={{ compare: editor }}>
  {#if editor}
    <header>
      <KindChip kind={change.kind} />
      {#if row && review}<label>
          <input
            type="checkbox"
            checked={review.checked.has(checkKey(row))}
            onchange={() => review?.toggleCheck(row!)}
          />
          {t('checked')}
        </label>{/if}
      <button
        title={review?.revertDisabledReason}
        disabled={!review?.canRevert}
        onclick={() => void review?.revert(change)}
      >
        {t('revert')}
      </button>
    </header>
  {/if}
  {#if display.inline}
    <div class="inline-diff">
      <DiffText
        words={change.words}
        side="inline"
        highlight={display.highlight}
      />
    </div>
  {/if}
  {#if !display.inline || display.identifiers || display.characters || display.speed || change.style_changed || (editor && change.timing_changed)}
    <div class={{ columns: editor, lines: !editor }}>
      {#each ['original', 'revised'] as const as side (side)}
        <div class={{ orig: side === 'original' }}>
          {#if editor}<span class="label">{t(side)}</span>{:else}<span
              class="sign"
              role="img"
              aria-label={t(
                side === 'original' ? 'originalText' : 'revisedText',
              )}
            >
              {side === 'original' ? '−' : '+'}
            </span>{/if}
          <div>
            {#each change[side] as cue, i (cue.source_index)}
              <div>
                {#if display.identifiers}<small class="identifier">
                    {cue.srt_label != null
                      ? '#' + cue.srt_label
                      : t('cuePosition', {
                          position: cue.source_index + 1,
                        })}
                  </small>
                {/if}
                {#if !display.inline}<DiffText
                    words={cueWords(change, side, i)}
                    {side}
                    highlight={display.highlight}
                  />{/if}
              </div>
              {#if display.characters || display.speed}<small
                  class="readability"
                >
                  {#if display.characters}
                    <span>
                      {t('characterTotal', { total: cue.characters })}
                    </span>
                    {#if cue.line_lengths.length}
                      <span>
                        {t('lineLengths')}
                        {#each cue.line_lengths as length, line (line)}
                          {#if line > 0}
                            /
                          {/if}
                          {#if length > limit}<strong>
                              {t('overLimit', { length, limit })}
                            </strong>{:else}{length}{/if}
                        {/each}
                      </span>
                    {/if}
                  {/if}
                  {#if display.speed}
                    {#if cue.reading_speed.status === 'finite'}
                      <span>
                        {text.t('measurements:ratedSpeed', {
                          rate:
                            cue.reading_speed.value == null
                              ? t('unrated')
                              : number.format(cue.reading_speed.value),
                          rating: cue.speed_band
                            ? text.t(`measurements:${cue.speed_band}`)
                            : t('unrated'),
                        })}
                      </span>
                    {:else if cue.reading_speed.reason === 'reading_allowance'}
                      <strong>{t('insufficientTime')}</strong>
                    {:else}
                      <span>
                        {text.t(`measurements:${cue.reading_speed.reason}`)}
                      </span>
                    {/if}
                  {/if}
                </small>{/if}
              {#if editor && change.timing_changed}<small>
                  {formatTime(cue.start_ms)} → {formatTime(cue.end_ms)}
                </small>{/if}
              {#if change.style_changed}<small>
                  {cue.style ?? ''}
                  {cue.actor ?? ''}
                </small>{/if}
            {:else}<small>
                {t(side === 'original' ? 'missing' : 'removed')}
              </small>{/each}
          </div>
        </div>
      {/each}
    </div>
  {/if}
  {#if deltas.length || band}
    <footer>
      {#each deltas as delta (delta)}<span>{delta}</span>{/each}{#if band}<span
          class="band"
        >
          {band}
        </span>{/if}
    </footer>
  {/if}
</div>

<style>
  .inline-diff {
    padding: 4px 8px;
    overflow-wrap: anywhere;
    font-size: 12.5px;
  }
  .compare,
  .lines,
  footer {
    overflow-wrap: anywhere;
  }
  button {
    white-space: normal;
    max-width: 100%;
  }
  .compare {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    overflow: hidden;
  }
  header,
  footer {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    padding: 4px 8px;
    font-size: 11px;
  }
  header {
    background: var(--surface-raised);
    color: var(--text-muted);
  }
  header label {
    margin-left: auto;
  }
  .columns {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .columns > div {
    padding: 6px 8px;
  }
  .columns > div + div {
    border-left: 1px solid var(--line);
  }
  .label,
  small {
    display: block;
    color: var(--text-muted);
    font-size: 10.5px;
  }
  .identifier {
    font-variant-numeric: tabular-nums;
    font-weight: 600;
  }
  small.readability {
    display: flex;
    flex-wrap: wrap;
    column-gap: 0.8em;
    font-size: 11px;
  }
  .readability strong {
    color: var(--err);
  }
  .label {
    text-transform: uppercase;
    font-weight: 600;
    letter-spacing: 0.05em;
  }
  .lines > div {
    display: grid;
    grid-template-columns: 12px minmax(0, 1fr);
    gap: 4px;
    font-size: 12.5px;
  }
  .orig {
    color: var(--text-muted);
  }
  .sign {
    color: var(--kind-added);
    font-family: var(--font-mono);
  }
  .orig .sign {
    color: var(--kind-removed);
  }
  footer {
    padding-inline: 0;
  }
  .compare footer {
    padding-inline: 8px;
    border-top: 1px solid var(--line);
  }
  footer span {
    font: 10.5px var(--font-mono);
    background: var(--kind-timing-soft);
    color: var(--kind-timing);
    border-radius: 4px;
    padding-inline: 5px;
  }
  footer .band {
    color: var(--text-muted);
    background: var(--surface-raised);
  }
</style>
