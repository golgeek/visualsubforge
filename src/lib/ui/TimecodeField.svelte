<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { nudgeTimecode } from './timecode-nudge';

  const t = $derived(interfaceText().getFixedT(null, 'editor'));
  let {
    edge,
    value = $bindable(),
    disabled = false,
    readonly = false,
    frameRate = null,
    timeStepMs,
    errorId,
    onerror,
    onkeydown,
  }: {
    edge: 'start' | 'end';
    value: string;
    disabled?: boolean;
    readonly?: boolean;
    frameRate?: number | null;
    timeStepMs: number;
    errorId: string | undefined;
    onerror: (message: string) => void;
    onkeydown?: (event: KeyboardEvent) => void;
  } = $props();
  const hint = $derived(
    frameRate === null
      ? t('noFrame')
      : t('frame', { rate: frameRate.toFixed(3) }),
  );
  function nudge(direction: -1 | 1) {
    if (frameRate === null) return;
    try {
      value = nudgeTimecode(
        value,
        direction,
        frameRate,
        timeStepMs,
        interfaceText(),
      );
    } catch (error) {
      onerror(error instanceof Error ? error.message : String(error));
    }
  }
</script>

<label>
  <span>{t(edge)}</span>
  <span class={['field', { invalid: !!errorId }]}>
    <button
      type="button"
      aria-label={t(edge === 'start' ? 'startBack' : 'endBack')}
      title={hint}
      disabled={disabled || readonly || frameRate === null}
      onmousedown={(event) => event.preventDefault()}
      onclick={() => nudge(-1)}
    >
      −
    </button>
    <input
      aria-label={t(edge === 'start' ? 'cueStart' : 'cueEnd')}
      bind:value
      {disabled}
      {readonly}
      {onkeydown}
      aria-invalid={!!errorId}
      aria-describedby={errorId}
      spellcheck="false"
    />
    <button
      type="button"
      aria-label={t(edge === 'start' ? 'startForward' : 'endForward')}
      title={hint}
      disabled={disabled || readonly || frameRate === null}
      onmousedown={(event) => event.preventDefault()}
      onclick={() => nudge(1)}
    >
      +
    </button>
  </span>
</label>

<style>
  label,
  .field {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  label {
    gap: 5px;
    font-size: 11px;
  }
  input {
    width: calc(13ch + 14px);
    flex: none;
    min-width: 0;
    font-family: var(--font-mono);
    font-size: 11px;
  }
  button {
    padding: 1px 4px;
    min-width: 18px;
  }
  .invalid input {
    outline: 1px solid var(--err);
  }
</style>
