<script lang="ts" module>
  import { fontFamilies } from '../client';
  let request: Promise<string[]> | undefined;
  function names() {
    return (request ??= fontFamilies().catch(() => {
      request = undefined;
      return [];
    }));
  }
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  const uid = $props.id();
  let {
    value,
    disabled = false,
    onchange,
  }: {
    value: string;
    disabled?: boolean;
    onchange: (value: string) => void;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'styles'));
  let families = $state.raw<string[] | null>(null);
  const known = $derived(
    ['serif', 'sans-serif', 'monospace'].includes(value.toLowerCase()) ||
      families?.some((name) => name.toLowerCase() === value.toLowerCase()),
  );
  const matches = $derived(
    families
      ?.filter((name) =>
        name.toLowerCase().includes(value.trim().toLowerCase()),
      )
      .slice(0, 100) ?? [],
  );
  onMount(() => {
    let live = true;
    void names().then((result) => {
      if (live) families = result;
    });
    return () => {
      live = false;
    };
  });
</script>

<label
  >{t('family')}
  <input
    type="text"
    list={uid}
    maxlength="256"
    {value}
    {disabled}
    autocomplete="off"
    oninput={(e) => onchange(e.currentTarget.value)}
  />
</label>
<datalist id={uid}
  >{#each matches as name (name)}<option value={name}></option>{/each}</datalist
>
<div aria-live="polite">
  {!families
    ? t('looking')
    : !families.length
      ? t('unverified')
      : known
        ? t('available')
        : t('missingFamily')}
</div>

<style>
  label {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  input {
    min-width: 0;
    width: 100%;
    box-sizing: border-box;
  }
  div {
    margin-top: 4px;
    block-size: 2.6lh;
    overflow: auto;
    color: var(--text-muted);
    font-size: 12px;
  }
</style>
