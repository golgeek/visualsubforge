import type { TimingMetric } from '../client';

export type SpacingSide = 'before' | 'after';

function clockSeconds(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const tail = String(seconds % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${tail}`
    : `${minutes}:${tail}`;
}

export function formatLiveRate(rate: TimingMetric['rs']): string {
  if (
    rate.status !== 'finite' ||
    rate.value === null ||
    !Number.isFinite(rate.value)
  )
    return '—';
  const tenths = Math.round(rate.value * 10);
  return tenths >= 10_000 ? '999+' : (tenths / 10).toFixed(1);
}

export function formatLiveDuration(milliseconds: number): string {
  const roundedMs = Math.round(milliseconds);
  if (roundedMs < 60_000) return `${(roundedMs / 1000).toFixed(3)} s`;
  const seconds = Math.floor(roundedMs / 1000);
  const fraction = String(roundedMs % 1000).padStart(3, '0');
  return `${clockSeconds(seconds)}.${fraction}`;
}

export function formatLiveSpacing(milliseconds: number, side: SpacingSide) {
  const magnitude = Math.abs(milliseconds);
  const wholeMs = Math.round(magnitude);
  const hundredths = Math.round(magnitude / 10);
  const sign = milliseconds < 0 ? '−' : milliseconds > 0 ? '+' : '';
  let time: string;
  if (hundredths >= 6000) {
    const seconds = Math.round(magnitude / 1000);
    time = seconds >= 100 * 3600 ? '100+ h' : clockSeconds(seconds);
  } else if (magnitude > 0 && wholeMs < 10) {
    time = `${(wholeMs / 1000).toFixed(3)} s`;
  } else {
    time = `${(hundredths / 100).toFixed(2)} s`;
  }
  return { side, marker: side === 'before' ? '◂' : '▸', value: sign + time };
}
