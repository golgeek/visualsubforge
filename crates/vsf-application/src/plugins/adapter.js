/* global vssGeneral, vssAdvances */
// Evaluated inside the bounded helper. Rust appends the single invocation.
function pluginAdapter(input) {
  // A package can throw arbitrary text, including our own diagnostics. Only
  // a failed adapter lookup can record a missing input. Never return edits
  // after a failed lookup, even if the script catches the exception.
  const failure = { missing: null };
  try {
    return runPlugin(input, failure);
  } catch (error) {
    if (input.reportMissingInputs && failure.missing)
      return { missing: failure.missing };
    throw error;
  }
}
function runPlugin(input, failure) {
  const evaluate = (0, eval);
  const manifest = input.package.manifest;
  const isLegacy = manifest.api === 'vss-1';
  const general = manifest.requires.includes('vss-general');
  // Keep adapter matches private. Only package code updates the VSS registers.
  const nativeExec = Function.prototype.call.bind(RegExp.prototype.exec);
  const newline = /\r?\n/g;
  newline.exec = RegExp.prototype.exec;
  if (isLegacy) {
    // QuickJS routes test and the RegExp symbol methods through exec. Observe
    // the one native match, leaving lastIndex and the returned array alone.
    // Copy at most nine strings: scripts can mutate the array after exec.
    const captures = Object.create(null);
    let count = 0;
    for (let i = 1; i <= 9; i++)
      Object.defineProperty(RegExp, '$' + i, {
        get: () => captures[i] ?? '',
        configurable: true,
      });
    RegExp.prototype.exec = function exec(text) {
      const match = nativeExec(this, text);
      if (match === null || (match.length === 1 && count === 0)) return match;
      const next = match.length > 10 ? 9 : match.length - 1;
      for (let i = 1; i <= next; i++) captures[i] = match[i];
      for (let i = next + 1; i <= count; i++) captures[i] = '';
      count = next;
      return match;
    };
  }
  // The Windows editor expands ASS/SSA hard breaks before the split hook.
  // CRLF and the raw escape both occupy two UTF-16 units. Keep the document
  // and all non-split actions in their existing raw representation.
  const splitAss =
    general &&
    input.settings.Action === 'OnSplitSubtitle' &&
    (input.format === 'ass' || input.format === 'ssa');
  const original = input.cues;
  // Keep the original for comparison. Copy a cue only on its first write.
  // Both APIs still read through state, including edits to neighbours.
  const state = original.slice();
  const byId = new Map();
  for (let i = 0; i < state.length; ++i) byId.set(state[i].id, i);
  // Rust has already checked that every scope ID exists and is unique.
  const scope =
    input.scope.length === state.length ? null : new Set(input.scope);
  // Selection membership is fixed for this invocation. Cue fields stay live
  // in state and are read when an API call creates a snapshot or wrapper.
  const selectedPositions = input.context.selection
    .map((id) => byId.get(id))
    .sort((left, right) => left - right);
  // Dense captured indexes need an array, not the engine's slower numeric Map.
  const wrappers = [];
  const identity = new WeakMap();
  const findings = [];
  // Optional display hints are independent of script results. No catalog
  // or language enters the helper. Capture primitive arguments by value.
  const display = { status: null, columns: [], findings: Object.create(null) };
  let finding;
  let metadataBudget = 65536;
  const messageKey = (key) =>
    typeof key === 'string' &&
    key.length <= 128 &&
    nativeExec(/^[A-Za-z_$][\w$]*$/, key)
      ? key
      : null;
  const message = (key, args = {}) => {
    if (
      !input.collectMessages ||
      !messageKey(key) ||
      !args ||
      typeof args !== 'object' ||
      Array.isArray(args)
    )
      return null;
    const values = Object.create(null);
    const names = Object.keys(args);
    if (names.length > 16) return null;
    for (const name of names) {
      if (name.length > 64 || !nativeExec(/^[a-zA-Z][a-zA-Z0-9_]*$/, name))
        return null;
      const value = args[name];
      if (
        typeof value === 'string'
          ? value.length > 1024
          : !Number.isFinite(value)
      )
        return null;
      values[name] = value;
    }
    return { key, args: values };
  };
  const logs = [];
  let logBytes = 0;
  let poison = null;
  let writable = false;
  const fail = (message, missing = null) => {
    if (poison === null) failure.missing = missing;
    poison ??= message;
    throw new Error(message);
  };
  const checkedString = (value, limit, label) => {
    if (typeof value !== 'string' || value.length > limit)
      fail(`${label} must be a bounded string`);
    return value;
  };
  const indexOf = (id) => {
    if (typeof id !== 'string' || !byId.has(id)) fail('Unknown cue identity');
    return byId.get(id);
  };
  // Checkers often read the same selection for every cue. Reuse its
  // frozen snapshots until a write, including writes inside the same fix.
  let selectionSnapshot;
  const set = (index, field, value) => {
    if (!writable) fail('Checker and initialization code cannot change cues');
    // General actions often add a fractional frame duration (e.g. 1001/24).
    // Only round in-range, finite endpoint writes, never coerce or clamp.
    if (
      general &&
      field !== 'text' &&
      Number.isFinite(value) &&
      value >= 0 &&
      value <= 2147483647
    )
      value = Math.round(value);
    if (field === 'text') checkedString(value, 16 * 1024 * 1024, 'Cue text');
    else if (
      !Number.isSafeInteger(value) ||
      value < 0 ||
      value >
        (input.package.manifest.api === 'vss-1' ? 2147483647 : 35999999999)
    )
      fail('Cue times must be exact supported integer milliseconds');
    if (state[index] === original[index]) state[index] = { ...original[index] };
    state[index][field] = value;
    selectionSnapshot = undefined;
  };
  // Deliberately mirrors the legacy tag-removal convention, not VSF reading
  // projection: retain CRLF/entities/ASS escapes; unclosed tags stay literal.
  const stripped = (text) => {
    let plain = '',
      start = 0;
    for (let i = 0; i < text.length; ++i) {
      const ass =
        text[i] === '{' && text[i + 1] === '\\' && i + 3 < text.length;
      if (!ass && text[i] !== '<') continue;
      const end = text.indexOf(ass ? '}' : '>', i + 1);
      // The legacy scanner stops at the first unclosed opener, even if its
      // remainder contains another otherwise recognizable tag.
      if (end < 0) break;
      plain += text.slice(start, i);
      start = end + 1;
      i = end;
    }
    return plain + text.slice(start);
  };
  // Share accessor functions/descriptors instead of allocating new closures
  // for each cue. Dense lookup above addresses the measured numeric-Map cost.
  // Properties remain own/enumerable/nonconfigurable on each stable wrapper.
  const legacyProperties = {};
  for (const [name, field] of [
    ['Start', 'startMs'],
    ['Stop', 'endMs'],
    ['Text', 'text'],
  ]) {
    legacyProperties[name] = {
      enumerable: true,
      get() {
        const index = identity.get(this);
        if (field !== 'text') return state[index][field];
        const text = state[index].text;
        if (splitAss) return text.replaceAll('\\N', '\r\n');
        // Most cues are one line. Avoid constructing/running a RegExp when
        // there is no newline to normalize; literal ASS escapes stay literal.
        return text.includes('\n') ? text.replace(newline, '\r\n') : text;
      },
      set(value) {
        set(
          identity.get(this),
          field,
          field === 'text' &&
            typeof value === 'string' &&
            value.includes('\r\n')
            ? value.replaceAll('\r\n', splitAss ? '\\N' : '\n')
            : value,
        );
      },
    };
  }
  Object.assign(legacyProperties, {
    Index: {
      enumerable: true,
      get() {
        return identity.get(this) + 1;
      },
      set: () => {
        fail('Cue Index is read-only');
      },
    },
    StrippedText: {
      enumerable: true,
      get() {
        return stripped(this.Text);
      },
      set(value) {
        this.Text = value;
      },
    },
  });
  if (general) {
    // Some historical actions use lower-case spellings of the endpoints.
    for (const name of ['Start', 'Stop', 'Text'])
      legacyProperties[name.toLowerCase()] = {
        ...legacyProperties[name],
        enumerable: false,
      };
  }
  const legacy = (index) => {
    if (index < 0 || index >= state.length) return null;
    if (wrappers[index]) return wrappers[index];
    const result = Object.defineProperties({}, legacyProperties);
    Object.preventExtensions(result);
    identity.set(result, index);
    wrappers[index] = result;
    return result;
  };
  const neighbor = (cue, offset) => {
    if (cue === null) return null;
    if (!identity.has(cue)) fail('Expected a captured VSS subtitle wrapper');
    return legacy(identity.get(cue) + offset);
  };
  const expose = (name, value) =>
    Object.defineProperty(globalThis, name, {
      value,
      configurable: false,
      writable: false,
    });
  const supported = (name, value) =>
    new Proxy(Object.freeze(value), {
      get(target, property, receiver) {
        if (typeof property === 'symbol' || Reflect.has(target, property))
          return Reflect.get(target, property, receiver);
        return fail(
          `${name}.${property} is unavailable in this compatibility subset`,
        );
      },
      set: () => fail(`${name} is read-only`),
    });
  const sceneData = () =>
    input.context.scenes ??
    fail('Completed scene metadata is unavailable', 'scenes');
  const insertionIndex = (sorted, value, afterEqual) => {
    let low = 0,
      high = sorted.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (sorted[mid] < value || (afterEqual && sorted[mid] === value))
        low = mid + 1;
      else high = mid;
    }
    return low;
  };
  const sceneIndex = (time, previous) => {
    if (!Number.isSafeInteger(time))
      fail('Scene lookup requires integer milliseconds');
    const index = insertionIndex(sceneData().cutsMs, time, previous);
    return previous ? index - 1 : index;
  };
  const scene = {
    Visible: input.context.scenes != null,
    GetCount: () => sceneData().cutsMs.length,
    GetAt: (index) =>
      Number.isInteger(index)
        ? (sceneData().cutsMs[index] ?? -1)
        : fail('Invalid scene index'),
    GetNext: (time) => sceneData().cutsMs[sceneIndex(time, false)] ?? -1,
    GetPrevious: (time) => sceneData().cutsMs[sceneIndex(time, true)] ?? -1,
    Contains: (start, stop) => {
      if (!Number.isSafeInteger(stop))
        fail('Scene lookup requires integer milliseconds');
      const next = scene.GetNext(start);
      return next !== -1 && next <= stop;
    },
    get StartOffset() {
      return sceneData().startOffsetMs;
    },
    get StopOffset() {
      return sceneData().stopOffsetMs;
    },
    get FilterOffset() {
      return sceneData().filterOffsetMs;
    },
  };
  const prefs = input.context.preferences;
  const core = {
    IsUnicode: true,
    GetSubCount: () => state.length,
    GetSubAt: (index) =>
      Number.isInteger(index) ? legacy(index) : fail('Invalid subtitle index'),
    GetFirst: () => legacy(0),
    GetNext: (cue) => neighbor(cue, 1),
    GetPrevious: (cue) => neighbor(cue, -1),
    GetSelectedCount: () => selectedPositions.length,
    GetFirstSelected: () => legacy(selectedPositions[0] ?? -1),
    GetNextSelected: (cue) => {
      if (cue === null) return null;
      if (!identity.has(cue)) fail('Expected a captured VSS subtitle wrapper');
      const next = insertionIndex(selectedPositions, identity.get(cue), true);
      return legacy(selectedPositions[next] ?? -1);
    },
    GetAudioCursorPosition: () =>
      input.context.cursorMs ?? fail('Audio cursor is unavailable', 'cursor'),
    MinimumBlank: prefs.minimumBlankMs,
    MinimumDuration: prefs.minimumDurationMs,
    MaximumDuration: prefs.maximumDurationMs,
    CpsTarget: prefs.cpsTarget,
    get RsTargetIndex() {
      return (
        prefs.rsTargetIndex ??
        fail('RS target index is unavailable', 'rsTarget')
      );
    },
  };
  if (manifest.requires.includes('approximate-text-width')) {
    // A fixed 96 DPI profile keeps the helper independent of installed fonts.
    // Measured via scripts/vss-gdi.py --profile, including linked fonts.
    // Keep only per-character data, never user strings or unbounded caches.
    const advances = new Map();
    for (const [width, chars] of Object.entries(vssAdvances))
      for (const char of chars) advances.set(char, Number(width));
    core.MeasureStringWidth = (font, size, bold, text) => {
      if (
        typeof font !== 'string' ||
        !Number.isFinite(size) ||
        size <= 0 ||
        size > 1000 ||
        typeof text !== 'string'
      )
        fail('Invalid text measurement');
      const measured = size === 18 && bold;
      let pixels = 0;
      let em = 0;
      for (const c of text) {
        if (measured) {
          const width = advances.get(c);
          if (width !== undefined) {
            pixels += width;
            continue;
          }
          if (c >= '\u4e00' && c <= '\u9fff') {
            pixels += 24;
            continue;
          }
        }
        if (nativeExec(/[\p{Mark}\p{Control}\p{Format}]/u, c)) continue;
        if (nativeExec(/[ilI.,!':;| ]/, c)) em += 0.28;
        else if (nativeExec(/[mwMW@]/, c)) em += 0.86;
        else if (nativeExec(/\p{Uppercase_Letter}/u, c)) em += 0.67;
        else if (c.codePointAt(0) >= 0x2e80) em += 1;
        else em += 0.53;
      }
      return pixels + Math.round((em * size * 96 * (bold ? 1.06 : 1)) / 72);
    };
  }

  expose('SceneChange', supported('SceneChange', scene));
  const log = (message) => {
    checkedString(message, 1024, 'Log message');
    logBytes += message.length * 4;
    if (logs.length >= 100 || logBytes > 16384)
      fail('Plugin log limit exceeded');
    logs.push(message);
  };
  expose('ScriptLog', log);
  if (manifest.requires.includes('approximate-text-width'))
    log(
      'Text widths use a portable estimate. Review pixel-based findings before accepting.',
    );
  const runGeneral = general
    ? vssGeneral({
        display,
        core,
        nativeExec,
        expose,
        legacy,
        selection: selectedPositions,
        textSelection: input.context.textSelection,
        feedback: input.feedback,
        rows: input.feedback?.columns
          ? input.scope.map((id) => [id, indexOf(id)])
          : [],
        fail,
        checkedString,
        log,
      })
    : null;
  expose('VSSCore', supported('VSSCore', core));
  const legacySources = input.package.legacy;
  const hasOwn = Object.hasOwn;
  let stack = [];
  const load = (name) => {
    checkedString(name, 255, 'Script path');
    name = name.replaceAll('\\', '/');
    // Only conventional general-plugin masks over already captured siblings.
    if (general && (name === 'action_*.js' || name === 'column_*.js')) {
      const current = stack.at(-1) ?? manifest.entry;
      const dir = current.slice(0, current.lastIndexOf('/') + 1);
      const prefix = dir + name.slice(0, -4);
      const files = Object.keys(input.package.files).filter(
        (path) =>
          path.startsWith(prefix) &&
          path.endsWith('.js') &&
          !path.includes('/', dir.length),
      );
      for (const path of files.sort()) load(path.slice(dir.length));
      return true;
    }
    if (name.startsWith('/') || nativeExec(/[:*?\0]/, name))
      fail('Only explicit package-local script paths are supported');
    const base = (stack.at(-1) ?? input.package.manifest.entry)
      .split('/')
      .slice(0, -1);
    for (const part of name.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') {
        if (!base.length) fail('Script path escapes the package');
        base.pop();
      } else base.push(part);
    }
    const path = base.join('/');
    if (!hasOwn(input.package.files, path))
      fail(`Missing package script: ${path}`);
    if (
      legacySources &&
      hasOwn(legacySources, path) &&
      legacySources[path].unavailable
    )
      fail(
        `${manifest.entry} requires ${path}. That script was skipped. Check its encoding and refresh the folder.`,
      );
    if (stack.includes(path) || stack.length >= 16)
      fail('Cyclic or excessive package script loading');
    stack.push(path);
    try {
      evaluate(input.package.files[path]);
    } finally {
      stack.pop();
    }
    return true;
  };
  expose('LoadScript', load);
  const stringBytes = (value) => {
    let size = 0;
    for (const character of value) {
      const code = character.codePointAt(0);
      size += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
      if (size > 4096) break;
    }
    return size;
  };
  const scalar = (value) =>
    typeof value === 'boolean' ||
    (typeof value === 'string' &&
      value.length <= 4096 &&
      stringBytes(value) <= 4096) ||
    (typeof value === 'number' &&
      Number.isFinite(value) &&
      Math.abs(value) <= Number.MAX_SAFE_INTEGER);
  let settings = { ...input.package.manifest.settings };
  const modern = (index) =>
    index < 0 || index >= state.length
      ? null
      : Object.freeze({ ...state[index] });
  const vsf = {
    version: 1,
    findingMessage(key, args) {
      finding = message(key, args);
    },
    statusMessage(key, args) {
      display.status = message(key, args);
    },
    columnId(key) {
      display.columnId = messageKey(key);
    },
    sourceFormat: input.format,
    preferences: Object.freeze({ ...prefs }),
    cursorMs: input.context.cursorMs,
    get settings() {
      return Object.freeze({ ...settings });
    },
    getCue: (id) => modern(indexOf(id)),
    getNext: (id) => modern(indexOf(id) + 1),
    getPrevious: (id) => modern(indexOf(id) - 1),
    getAllCues: () => Object.freeze(state.map((_, index) => modern(index))),
    getSelection: () =>
      (selectionSnapshot ??= Object.freeze(selectedPositions.map(modern))),
    getSceneCuts: () => Object.freeze([...sceneData().cutsMs]),
    update: (id, patch) => {
      const index = indexOf(id);
      if (!patch || typeof patch !== 'object' || Array.isArray(patch))
        fail('Cue update must be an object');
      for (const [field, value] of Object.entries(patch)) {
        if (!['text', 'startMs', 'endMs'].includes(field))
          fail(`Unsupported cue update field: ${field}`);
        set(index, field, value);
      }
    },
    log,
  };
  expose('VSF', Object.freeze(vsf));
  Object.defineProperty(globalThis, 'VSSPlugin', {
    value: undefined,
    writable: true,
  });
  Object.defineProperty(globalThis, 'VSFPlugin', {
    value: undefined,
    writable: true,
  });
  // Entry is already canonical and package-root relative; nested loads are relative.
  stack = [input.package.manifest.entry];
  evaluate(input.package.files[input.package.manifest.entry]);
  if (poison) throw new Error(poison);
  stack = [];
  const plugin = general
    ? (globalThis.VSSPlugin ?? {})
    : isLegacy
      ? globalThis.VSSPlugin
      : globalThis.VSFPlugin;
  if (!plugin || typeof plugin !== 'object')
    fail('Plugin did not register its rule object');
  const check = plugin[isLegacy ? 'HasError' : 'check'];
  const fix = plugin[isLegacy ? 'FixError' : 'fix'];
  if (!general && typeof check !== 'function')
    fail(
      isLegacy
        ? 'Missing HasError. For general_plugin.js add vss-general to manifest requires.'
        : 'Plugin must provide a checker',
    );
  if (!general && input.mode === 'fix' && typeof fix !== 'function')
    fail('Plugin has no reversible fix callback');
  if (isLegacy) {
    settings = {};
    for (const key of Object.keys(plugin).filter((name) =>
      name.startsWith('Param'),
    )) {
      const value = plugin[key]?.Value;
      if (!scalar(value)) fail(`Unsupported VSS parameter: ${key}`);
      settings[key] = value;
    }
  }
  for (const overrides of [input.package.manifest.settings, input.settings]) {
    for (const [key, value] of Object.entries(overrides)) {
      if (general && key === 'Action' && overrides === input.settings) continue;
      if (
        !Object.hasOwn(settings, key) ||
        !scalar(value) ||
        typeof value !== typeof settings[key]
      )
        fail(`Unknown or mistyped plugin setting: ${key}`);
      settings[key] = value;
      if (isLegacy) plugin[key].Value = value;
    }
  }
  if (Object.keys(settings).length > 64)
    fail('Plugin has more than 64 parameters');
  const name = isLegacy && !general ? plugin.Name : manifest.name;
  checkedString(name, 256, 'Plugin name');
  let summary = null;
  if (general) {
    const action = input.settings.Action ?? null;
    if (input.mode === 'fix' ? typeof action !== 'string' : action !== null)
      fail(
        'Check to list available VSS actions, then preview with the Action setting.',
      );
    summary = runGeneral(plugin, action, (execute) => {
      writable = true;
      try {
        execute();
      } finally {
        writable = false;
      }
    });
  } else
    for (let index = 0; index < state.length; ++index) {
      if (scope && !scope.has(state[index].id)) continue;
      writable = false;
      const args = isLegacy
        ? [legacy(index), legacy(index - 1), legacy(index + 1)]
        : [modern(index), vsf];
      finding = null;
      const message = check.apply(plugin, args);
      if (message !== null && typeof message !== 'string')
        fail('Checker must return a string or null');
      if (message) {
        checkedString(message, 1024, 'Finding');
        findings.push({ cueId: state[index].id, message });
        if (finding && metadataBudget > 0) {
          metadataBudget -= 32 + JSON.stringify(finding).length;
          if (metadataBudget >= 0) display.findings[state[index].id] = finding;
        }
        if (input.mode === 'fix') {
          writable = true;
          const result = fix.apply(plugin, args);
          writable = false;
          if (result && typeof result.then === 'function')
            fail('Async fix callbacks are unsupported');
        }
      }
    }
  if (poison) throw new Error(poison);
  const edits = [];
  if (input.mode === 'fix') {
    for (let index = 0; index < state.length; ++index) {
      const cue = state[index];
      const before = original[index];
      if (
        cue !== before &&
        (cue.startMs !== before.startMs ||
          cue.endMs !== before.endMs ||
          cue.text !== before.text)
      )
        edits.push({
          cueId: cue.id,
          startMs: cue.startMs,
          endMs: cue.endMs,
          text: cue.text,
        });
    }
  }
  return {
    version: 1,
    key: input.key,
    fingerprint: input.fingerprint,
    name,
    canFix: general
      ? Object.keys(summary.actions).length > 0
      : typeof fix === 'function',
    general: summary,
    ...(input.collectMessages
      ? {
          display: {
            status: display.status,
            columns: display.columns,
            findings: display.findings,
          },
        }
      : {}),
    settings,
    findings,
    logs,
    edits,
  };
}
// Rust appends the invocation after this declaration.
void pluginAdapter;
