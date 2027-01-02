<script lang="ts">
  import { untrack } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import { stlCueLayout, type Cue } from '../client';
  import type { ConversionSession } from './conversion-session.svelte';
  import {
    fields,
    place,
    readPresets,
    savePreset,
    storageKey,
    usesLastPicture,
    type Draft,
    type Field,
    type Preset,
  } from './stl-draft';
  import {
    templates,
    numericRules,
    switches,
    editableRules,
  } from './stl-templates';
  let {
    session,
    cues,
    generation,
    revision,
    index = $bindable(0),
  }: {
    session: ConversionSession;
    cues: Cue[];
    generation: number;
    revision: number;
    index: number;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'conversion'));
  const draft = $derived(session.draft);
  const settings = $derived(draft.settings);
  const template = $derived(
    templates.find((item) => item.json === draft.profile),
  );
  const parsed = $derived(editableRules(draft.profile));
  function changeRule(key: string, value: number | boolean | undefined) {
    if (parsed) profile(JSON.stringify({ ...parsed, [key]: value }, null, 2));
  }
  const cue = $derived(cues[index]);
  let programme: HTMLDetailsElement;
  let rules: HTMLDetailsElement;
  function focusInput(group: HTMLDetailsElement, key: string) {
    group.open = true;
    const input = group.querySelector<HTMLInputElement>(`input[name="${key}"]`);
    input?.focus();
    input?.scrollIntoView({ block: 'center' });
  }
  function required(profile: string, key: string) {
    try {
      return JSON.parse(profile)?.[key] === true;
    } catch {
      return false;
    }
  }
  const needTitle = $derived(
    required(draft.profile, 'require_programme_title') &&
      !settings.originalTitle.trim(),
  );
  const needEpisode = $derived(
    required(draft.profile, 'require_episode_title') &&
      !settings.episodeTitle?.trim(),
  );
  const needRevision = $derived(
    required(draft.profile, 'require_revision_number') &&
      !settings.revisionNumber.trim(),
  );
  const needCountry = $derived(
    required(draft.profile, 'require_country') && !settings.country.trim(),
  );
  const needLast = $derived(
    usesLastPicture(draft.profile) && !draft.lastPicture.trim(),
  );
  let inferred = $state.raw<Draft['settings']['placements'][number] | null>(
    null,
  );
  const placement = $derived(
    settings.placements.find((p) => p.cueId === String(cue?.id)) ??
      (inferred?.cueId === String(cue?.id) ? inferred : null),
  );
  const align = $derived(placement?.align ?? 2);
  const row = $derived(placement?.row ?? null);
  let count = $state<number | null>(null);
  $effect(() => {
    count = null;
    inferred = null;
    if (!cue) return;
    let active = true;
    void stlCueLayout(generation, revision, cue.id).then(
      ([n, mapped]) => {
        if (active) {
          count = n;
          inferred = mapped;
        }
      },
      () => {
        if (active) count = 0;
      },
    );
    return () => {
      active = false;
    };
  });
  const manual = $derived(count === 1 || count === 2);
  const offsets = $derived(
    Array.from(
      { length: manual ? (count ?? 0) : 0 },
      (_, i) => placement?.offsets[i] ?? 0,
    ),
  );
  let name = $state('');
  let message = $state('');
  let fileError = $state(false);
  let presets = $state.raw<Preset[]>([]);
  try {
    presets = readPresets(localStorage.getItem(storageKey) ?? '[]');
  } catch {
    message = untrack(() => t('presetError'));
  }
  function remember(next: Preset[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      presets = next;
      message = '';
    } catch {
      message = t('presetError');
    }
  }
  function save() {
    try {
      remember(savePreset(presets, name, draft));
    } catch {
      message = t('profileError');
    }
  }
  function load(nameToLoad: string) {
    const p = presets.find((item) => item.name === nameToLoad);
    if (!p) return;
    name = p.name;
    session.edit({
      ...draft,
      profile: p.profile,
      settings: { ...p.settings, placements: settings.placements },
    });
  }
  const limits: Partial<Record<Field, number>> = {
    country: 3,
    language: 2,
    revisionNumber: 2,
    programmeStart: 11,
  };
  function field(key: Field, value: string) {
    session.edit({ ...draft, settings: { ...settings, [key]: value } });
  }
  function move(v: number | null, a: number, indent = offsets) {
    if (a === 0 && !manual) return;
    if (cue) session.edit(place(draft, String(cue.id), v, a, indent));
  }
  function profile(value: string) {
    fileError = false;
    session.edit({ ...draft, profile: value });
  }
  async function openFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    profile('');
    const expected = session.draft;
    try {
      if (file.size > 65536) throw new RangeError();
      const text = new TextDecoder('utf-8', { fatal: true }).decode(
        await file.arrayBuffer(),
      );
      if (expected === session.draft) profile(text);
    } catch {
      if (expected === session.draft) fileError = true;
    }
  }
</script>

<fieldset disabled={!session.canConfigure}>
  <legend>EBU STL · 25</legend>
  {#if session.master}
    <p class="master">{t('masterCopy', { name: session.master.name })}</p>
    {#if session.master.openAttributes}
      <label class="normalize">
        <input
          type="checkbox"
          checked={!!draft.normalizeOpenAttributes}
          onchange={(e) =>
            session.edit({
              ...draft,
              normalizeOpenAttributes: e.currentTarget.checked,
            })}
        />{t('normalizeSpot', { total: session.master.openAttributes })}
      </label>
      <p>{t('attributeHint')}</p>
    {/if}
  {/if}
  {#if needTitle || needEpisode || needRevision || needCountry || needLast}
    <div class="required-fields">
      <strong>{t('beforeCheck')}</strong>
      {#if needTitle}<button
          onclick={() => focusInput(programme, 'originalTitle')}
        >
          {t('enterTitle')}
        </button>{/if}
      {#if needEpisode}<button
          onclick={() => focusInput(programme, 'episodeTitle')}
        >
          {t('enterEpisode')}
        </button>{/if}
      {#if needRevision}<button
          onclick={() => focusInput(programme, 'revisionNumber')}
        >
          {t('enterRevision')}
        </button>{/if}
      {#if needCountry}<button onclick={() => focusInput(programme, 'country')}>
          {t('enterCountry')}
        </button>{/if}
      {#if needLast}<button onclick={() => focusInput(rules, 'lastPicture')}>
          {t('enterLast')}
        </button>{/if}
    </div>
  {/if}
  <details bind:this={programme}>
    <summary>{t('programme')}</summary>
    <div class="fields">
      <label>
        {t('stlPresets')}<select
          onchange={(e) => {
            load(e.currentTarget.value);
            e.currentTarget.value = '';
          }}
        >
          <option value="">—</option>{#each presets as p (p.name)}<option
              value={p.name}
            >
              {p.name}
            </option>{/each}
        </select>
      </label>
      <label>{t('stlName')}<input maxlength="64" bind:value={name} /></label>
      <button disabled={!name.trim()} onclick={save}>{t('savePreset')}</button>
      <button
        disabled={!presets.some((p) => p.name === name.trim())}
        onclick={() => remember(presets.filter((p) => p.name !== name.trim()))}
      >
        {t('removePreset')}
      </button>
    </div>
    <p>{t('presetHelp')}</p>
    {#if message}<p role="alert">{message}</p>{/if}
    <div class="fields">
      {#each fields as key (key)}<label>
          {t(key)}<input
            name={key}
            type={key.endsWith('Date') ? 'date' : 'text'}
            placeholder={key === 'programmeStart' ? 'HH:MM:SS:FF' : ''}
            maxlength={limits[key] ?? 32}
            value={settings[key]}
            oninput={(e) => field(key, e.currentTarget.value)}
          />
        </label>{/each}
    </div>
  </details>
  <details>
    <summary>{t('position')}</summary>
    {#if cue}
      <div class="paging">
        <button
          aria-label={t('previousCue')}
          disabled={!index}
          onclick={() => index--}
        >
          ◀
        </button>
        <label>
          {t('cueIndex')} · {cues.length}<input
            type="number"
            min="1"
            max={cues.length}
            value={index + 1}
            onchange={(e) => {
              index = Math.max(
                0,
                Math.min(
                  cues.length - 1,
                  Math.trunc(+e.currentTarget.value) - 1,
                ),
              );
              e.currentTarget.value = String(index + 1);
            }}
          />
        </label>
        <button
          aria-label={t('nextCue')}
          disabled={index >= cues.length - 1}
          onclick={() => index++}
        >
          ▶
        </button>
      </div>
      <pre>{cue.text}</pre>
      {#if count !== null && !manual}<p role="alert">{t('noManual')}</p>{/if}
      <div class="fields">
        <label>
          {t('alignment')}<select
            disabled={count === null}
            value={String(align)}
            onchange={(e) => move(row, +e.currentTarget.value)}
          >
            {#each ['manual', 'left', 'center', 'right'] as label, i (label)}<option
                value={String(i)}
                disabled={i === 0 && !manual}
              >
                {t(label as 'manual' | 'left' | 'center' | 'right')}
              </option>{/each}
          </select>
        </label>
        <label>
          {t('row')}<input
            type="number"
            min="1"
            max="22"
            disabled={count === null}
            placeholder="Auto"
            value={row ?? ''}
            onchange={(e) =>
              move(
                e.currentTarget.value === '' ? null : +e.currentTarget.value,
                align,
              )}
          />
        </label>
        {#if align === 0}{#each offsets as offset, i (i)}<label>
              {t('indent', { line: i + 1 })}<input
                type="number"
                min="0"
                max="39"
                value={offset}
                onchange={(e) =>
                  move(
                    row,
                    align,
                    offsets.map((v, j) =>
                      j === i ? +e.currentTarget.value : v,
                    ),
                  )}
              />
            </label>{/each}{/if}
        <button disabled={!manual} onclick={() => move(1, align)}>
          {t('top')}
        </button><button
          disabled={count === null}
          onclick={() => move(inferred && count ? 24 - 2 * count : null, 2)}
        >
          {t('resetCue')}
        </button>
        {#if inferred}
          <button onclick={() => move(null, 2)}>{t('restoreSrt')}</button>
        {/if}
      </div>
      <p>{t('positionHelp')}</p>
    {/if}
  </details>
  <details bind:this={rules}>
    <summary>{t('stlProfile')}</summary>
    <div class="fields">
      <label>
        {t('stlProfile')}<select
          value={template?.id ?? 'custom'}
          onchange={(e) => {
            const item = templates.find(
              (item) => item.id === e.currentTarget.value,
            );
            profile(item?.json ?? '');
          }}
        >
          {#each templates as item (item.id)}<option value={item.id}>
              {t(item.label)}
            </option>{/each}
          <option value="custom">{t('custom')}</option>
        </select>
      </label>
      <label>
        {t('lastPicture')}<input
          name="lastPicture"
          placeholder="HH:MM:SS:FF"
          disabled={!usesLastPicture(draft.profile)}
          maxlength="11"
          value={draft.lastPicture}
          oninput={(e) =>
            session.edit({ ...draft, lastPicture: e.currentTarget.value })}
        />
      </label>
    </div>
    <p>{t('stlScope')}</p>
    {#if parsed}
      <div class="fields">
        {#each numericRules as rule (rule.key)}
          <label>
            {t(rule.label)}<input
              type="number"
              min={rule.min}
              max={rule.max}
              step="1"
              placeholder="—"
              value={Number(parsed[rule.key] ?? NaN)}
              onchange={(e) => {
                const el = e.currentTarget;
                if (el.validity.valid)
                  changeRule(
                    rule.key,
                    el.value === '' ? undefined : el.valueAsNumber,
                  );
                else {
                  el.value = String(parsed?.[rule.key] ?? '');
                }
              }}
            />
          </label>
        {/each}
        {#each switches as key (key)}
          <label class="normalize">
            <input
              type="checkbox"
              checked={parsed[key] === true}
              onchange={(e) => changeRule(key, e.currentTarget.checked)}
            />{t(key)}
          </label>
        {/each}
      </div>
    {/if}
    <p>{t('profileHint')}</p>
    <label>
      {t('profileFile')}<input
        type="file"
        accept=".json,application/json"
        onchange={(e) => void openFile(e.currentTarget)}
      />
    </label>
    {#if fileError}<p role="alert">{t('profileError')}</p>{/if}
    <label>
      {t('profileJson')}<textarea
        rows="5"
        spellcheck="false"
        value={draft.profile}
        oninput={(e) => profile(e.currentTarget.value)}></textarea>
    </label>
  </details>
</fieldset>

<style>
  .master {
    overflow-wrap: anywhere;
  }
  .required-fields {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    padding: 8px 0;
  }
  .required-fields strong {
    width: 100%;
  }
  label.normalize {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  label.normalize input {
    width: auto;
    flex: none;
  }

  fieldset,
  details,
  label,
  button,
  select,
  input,
  textarea {
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
  }
  fieldset {
    border: 1px solid var(--line);
    border-radius: 8px;
    margin: 10px 0;
    padding: 0 12px 8px;
  }
  summary {
    cursor: pointer;
    padding: 9px 0;
    font-weight: 600;
  }
  details + details {
    border-top: 1px solid var(--line);
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 16em), 1fr));
    gap: 10px;
    margin-bottom: 12px;
  }
  label {
    display: grid;
    gap: 4px;
    font-size: 0.94em;
  }
  input,
  textarea,
  select {
    width: 100%;
    padding: 5px;
    color: var(--text);
    background: var(--surface-panel);
    border: 1px solid var(--line-strong);
    border-radius: 4px;
  }
  button {
    white-space: normal;
  }
  .paging {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 6px;
    align-items: end;
  }
  pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-height: 7em;
    overflow: auto;
  }
  p {
    font-size: 0.92em;
    line-height: 1.45;
  }
  textarea {
    resize: vertical;
  }
</style>
