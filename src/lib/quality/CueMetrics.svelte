<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';

  import type { QualityMetric, QualityProfile } from '../client';
  import Meter from '../ui/Meter.svelte';
  import { rate, rateReason, rating } from './quality-display';

  const t = $derived(interfaceText().getFixedT(null, 'editor'));
  let {
    value,
    label,
    profile,
  }: {
    value: QualityMetric;
    label: string;
    profile: QualityProfile;
  } = $props();
  const rs = $derived(
    value.data.rs.status === 'finite' ? value.data.rs.value : null,
  );
  const cps = $derived(
    value.data.cps.status === 'finite' ? value.data.cps.value : null,
  );
</script>

<div class="cue-metrics" aria-label={t('metrics', { label })}>
  <strong>{label}</strong>
  <div
    class="reading"
    title={rateReason(value.data.rs, interfaceText()) ||
      rating(value.data.rating, interfaceText())}
  >
    <span>RS {rate(value.data.rs)}</span>
    <Meter
      value={rs}
      maximum={profile.rules.speed.maximumRsExclusive ?? Math.max(1, rs ?? 1)}
      label={t('reading', { label })}
    />
  </div>
  <div class="reading" title={rateReason(value.data.cps, interfaceText())}>
    <span>CPS {rate(value.data.cps)}</span>
    <Meter
      value={cps}
      maximum={profile.rules.speed.maximumCps ?? Math.max(1, cps ?? 1)}
      label={t('cps', { label })}
    />
  </div>
  <div class="reading">
    <span
      >{value.data.durationMs === null
        ? t('noDuration')
        : `${(value.data.durationMs / 1000).toFixed(3)} s`}</span
    >
    <Meter
      value={value.data.durationMs}
      maximum={profile.rules.duration.maximumMs}
      label={t('duration', { label })}
    />
  </div>
  <span
    >{t('summary', {
      characters: t('characters', { count: value.data.characters }),
      lines: t('lines', { count: value.lineCount }),
      longest: value.longestLine,
    })}</span
  >
</div>

<style>
  .cue-metrics {
    display: flex;
    align-items: center;
    gap: 4px 12px;
    flex-wrap: wrap;
    min-height: 28px;
    font-size: 11px;
    color: var(--text-muted);
  }
  strong {
    color: var(--text);
  }
  .reading {
    min-width: 90px;
    flex-shrink: 0;
  }
  .reading span {
    display: block;
    margin-bottom: 3px;
  }
</style>
