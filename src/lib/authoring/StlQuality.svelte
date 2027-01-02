<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import type { ConversionSession } from './conversion-session.svelte';
  import { stlLive } from './stl-live.svelte';
  let {
    session,
    index = $bindable(0),
    oncue,
  }: {
    session: ConversionSession;
    index: number;
    oncue: ((id: number) => void) | undefined;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'conversion'));
  const proof = $derived(session.proof);
  const q = $derived(proof?.quality);
  const frame = $derived(proof?.frames[index]);
  const palette = [
    '#fff',
    '#ff4141',
    '#32ff71',
    '#ffeb32',
    '#667dff',
    '#ff67ed',
    '#41faff',
    '#fff',
  ];
  const findings = $derived(
    q
      ? [
          ...q.structure.diagnostics.map((d) => ({
            ...d,
            severity: 'error',
            timecode: null,
            line: null,
          })),
          ...q.delivery.diagnostics,
        ]
      : [],
  );
</script>

{#if proof}
  <section aria-label={t('stlQuality')}>
    <h3>{t('stlQuality')}</h3>
    {#if q}
      <strong class={{ refused: !proof.passed }}>{t(q.status)}</strong>
      <p>
        {t('qualitySummary', {
          errors:
            q.delivery.errors + q.structure.errors + q.structure.unsupported,
          warnings: q.delivery.warnings,
          omitted: q.delivery.omitted + q.structure.omitted,
        })}
      </p>
      {#if q.delivery.tail === 'missing_last_picture'}<p role="alert">
          {t('missingLast')}
        </p>{/if}
      {#if q.delivery.tail_frames !== null}<p>
          {t('tailFrames', { frames: q.delivery.tail_frames })}
        </p>{/if}
      {#if findings.length}<ol>
          {#each findings as d, i (i)}
            {const target = $derived(
              d.block === null ? undefined : proof.frames[d.block - 1],
            )}
            <li class={{ refused: d.severity === 'error' }}>
              <b>{d.severity === 'warning' ? '⚠' : '✕'} {d.field} · {d.code}</b>
              {d.timecode ?? ''}
              {d.line ? ` · L${d.line}` : ''} — {d.code === 'missing_title' &&
              d.field === 'OPT'
                ? t('missingProgramme')
                : d.code === 'missing_title' && d.field === 'OET'
                  ? t('missingEpisode')
                  : d.code === 'tail_margin' && q.delivery.tail_frames !== null
                    ? t('shortTail', { frames: q.delivery.tail_frames })
                    : d.message}
              {#if target && oncue}<button
                  disabled={!session.canConfigure}
                  onclick={() => oncue?.(Number(target.cueId))}
                >
                  {t('viewCue', { id: target.cueId })}
                </button>{/if}
            </li>{/each}
        </ol>{/if}
    {:else}<p role="alert">{t('notEncoded')}</p>{/if}
    {#if frame}
      <div class="tools">
        <button
          aria-label={t('previousCue')}
          disabled={!index}
          onclick={() => index--}
        >
          ◀
        </button>
        <b>{index + 1} / {proof.frames.length}</b><button
          aria-label={t('nextCue')}
          disabled={index >= proof.frames.length - 1}
          onclick={() => index++}
        >
          ▶
        </button>
        <label>
          <input type="checkbox" bind:checked={stlLive.grid} />{t('showGrid')}
        </label>
        {#if q}<label>
            <input
              type="checkbox"
              checked={stlLive.enabled && stlLive.frames === proof.frames}
              onchange={(e) => session.preview(e.currentTarget.checked)}
            />{t('showVideo')}
          </label>{/if}
      </div>
      <div
        class={['screen', { grid: stlLive.grid }]}
        role="img"
        aria-label={t('previewLabel')}
      >
        {#each frame.rows as row, i (i)}<span
            class={{ overflow: row.cells > 40 || row.row > 22 }}
            style:color={palette[row.color]}
            style:left={`${row.column * 2.5}%`}
            style:top={`${((row.row - 1) * 100) / 23}%`}
          >
            {#each [...row.text.slice(0, 80)].slice(0, 40) as char, j (j)}<i>
                {char}
              </i>{/each}
          </span>{/each}
      </div>
      {#if frame.inferred}<p>{t('gridPlacement')}</p>{/if}
      {#each frame.rows as row, i (i)}<p
          class={{ refused: row.cells > 40 || row.row > 22 }}
        >
          {t('measure', {
            line: i + 1,
            characters: row.characters,
            bytes: row.bytes,
            cells: row.cells,
          })} · VP {row.row}
        </p>{/each}
      {#if stlLive.enabled}<p>{t('backToVideo')}</p>{/if}
    {/if}
    <button
      disabled={!session.canConfigure}
      onclick={() => void session.saveReport()}
    >
      {t('reportJson')}
    </button>
    <p>{t('reportHelp')}</p>
    {#if session.reportFailed}<p role="alert">{t('reportError')}</p>{/if}
    {#if session.receipt}<p role="status">✓ {session.receipt}</p>{/if}
  </section>
{/if}

<style>
  section {
    padding: 10px 12px;
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    min-width: 0;
  }
  h3 {
    margin: 0 0 8px;
  }
  p,
  li {
    font-size: 0.92em;
    line-height: 1.45;
    margin: 6px 0;
  }
  .refused,
  [role='alert'] {
    color: var(--err);
  }
  button {
    max-width: 100%;
    white-space: normal;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin: 10px 0;
  }
  .screen {
    position: relative;
    container-type: inline-size;
    overflow: hidden;
    background: #192330;
    aspect-ratio: 16/9;
    width: 100%;
    max-width: 540px;
    margin: auto;
  }
  .grid {
    background-image:
      linear-gradient(to right, #ffffff38 1px, transparent 1px),
      linear-gradient(to bottom, #ffffff38 1px, transparent 1px);
    background-size: 2.5% calc(100% / 23);
  }
  .screen span {
    position: absolute;
    background: black;
    display: flex;
    height: calc(200% / 23);
    align-items: center;
    white-space: pre;
  }
  .screen i {
    display: block;
    width: 2.5cqw;
    font: 700 3.75cqw/1 monospace;
    text-align: center;
  }
  .overflow {
    outline: 2px solid #ff5742;
  }
  ol {
    max-height: 14em;
    overflow: auto;
    padding-inline-start: 24px;
  }
</style>
