// One general-plugin snapshot in the same disposable helper as rule checks.
// This closure is never injected into the plugin's global object.
function vssGeneral({
  core,
  expose,
  legacy,
  selection,
  feedback,
  rows,
  fail,
  checkedString,
  log,
}) {
  const actions = Object.create(null);
  const hooks = new Map([
    ['OnRangeStartDblClick', 'Adjust selection start'],
    ['OnRangeStopDblClick', 'Adjust selection end'],
    ['OnSubtitleModification', 'Run subtitle modification hook'],
  ]);
  let status = '';
  let loading = true;
  const register = (id, caption) => {
    checkedString(id, 128, 'Action identifier');
    checkedString(caption, 256, 'Action caption');
    if (
      !loading ||
      !/^[A-Za-z_$][\w$]*$/.test(id) ||
      !caption.trim() ||
      Object.hasOwn(actions, id) ||
      Object.keys(actions).length >= 64 ||
      ['__proto__', 'prototype', 'constructor'].includes(id)
    )
      fail('Invalid, duplicate or excessive VSS action registration: ' + id);
    actions[id] = caption;
  };
  Object.assign(core, {
    INDEX_COL_IDX: 0,
    START_COL_IDX: 1,
    STOP_COL_IDX: 2,
    STYLE_COL_IDX: 3,
    TEXT_COL_IDX: 4,
    VO_COL_IDX: 5,
    LAST_CORE_COL_IDX: 5,
    // These optional methods are probed by the action pack. The dialog
    // captures whole cues only and has no insertion point within text.
    GetTextSelectionStart: undefined,
    GetTextSelectionLength: undefined,
    RegisterJavascriptAction(id, caption) {
      if (hooks.has(id)) fail('Reserved VSS hook name: ' + id);
      register(id, caption);
    },
  });
  expose('SetStatusBarText', (text) => {
    status = checkedString(text, 1024, 'VSS status');
  });
  const call = (obj, method, args) => {
    if (typeof obj?.[method] !== 'function')
      fail('Missing VSS callback: ' + method);
    const result = obj[method](...args);
    if (result && typeof result.then === 'function')
      fail('Async VSS callbacks are unsupported');
    return result;
  };
  return (plugin, action, edit) => {
    for (const id of Object.keys(actions)) {
      if (
        !Object.hasOwn(globalThis, id) ||
        typeof globalThis[id]?.onExecute !== 'function'
      )
        fail('Missing onExecute for VSS action ' + id);
    }
    for (const [id, label] of hooks) {
      if (typeof plugin[id] === 'function') register(id, label);
    }
    loading = false;
    const columns = [];
    const index = selection[0];
    const args =
      index === undefined
        ? []
        : [legacy(index), legacy(index - 1), legacy(index + 1)];
    const widths = [];
    const cell = (col, context, limit) => {
      if (
        plugin.HasColumnCustomText &&
        !call(plugin, 'HasColumnCustomText', [col])
      )
        return '';
      const value = call(plugin, 'GetColumnText', [col, ...context]);
      if (typeof value !== 'string' && !Number.isFinite(value) && value != null)
        fail('Invalid VSS column value');
      return checkedString(String(value ?? ''), limit, 'Column value');
    };
    if (feedback) {
      const method =
        feedback.modified && plugin.OnSubtitleModification
          ? 'OnSubtitleModification'
          : 'OnSelectedSubtitle';
      if (plugin[method]) call(plugin, method, args);
      if (!rows.length)
        return { actions, status, columns, cueIndex: index + 1 };
    }
    const count = plugin.GetExtraColumnsCount
      ? call(plugin, 'GetExtraColumnsCount', [])
      : 0;
    if (!Number.isInteger(count) || count < 0 || count > 32)
      fail('VSS plugins support up to 32 extra columns');
    if (feedback) {
      const flags = Array.from({ length: count }, (_, i) => {
        const col = core.LAST_CORE_COL_IDX + i + 1;
        return [
          col,
          plugin.IsColumnBGColorized &&
            call(plugin, 'IsColumnBGColorized', [col]),
        ];
      });
      const grid = rows.map(([id, pos]) => {
        const context = [legacy(pos), legacy(pos - 1), legacy(pos + 1)];
        return [
          id,
          flags.map(([col, colorized]) => {
            // Public VSS scripts cache an unrounded value for the color callback.
            const text = cell(col, context, 256);
            const color = colorized
              ? call(plugin, 'GetColumnBGColor', [col, ...context])
              : null;
            if (
              color != null &&
              (!Number.isInteger(color) || color < 0 || color > 0xffffff)
            )
              fail('Invalid VSS column color');
            return [text, color];
          }),
        ];
      });
      return { actions, status, columns, grid, cueIndex: index + 1 };
    }
    if (!count && !plugin.OnSelectedSubtitle && !Object.keys(actions).length)
      fail(
        'No supported VSS general callback. Use OnSelectedSubtitle, extra columns or a registered action. Split hooks are unsupported.',
      );
    if (plugin.OnSplitSubtitle)
      log('OnSplitSubtitle is unavailable in manual plugin review.');
    if (action !== null) {
      if (!Object.hasOwn(actions, action))
        fail('Unknown VSS action: ' + action);
      if (hooks.has(action) && !args.length)
        fail('Select a cue for this VSS hook.');
      edit(() =>
        hooks.has(action)
          ? call(plugin, action, args)
          : call(globalThis[action], 'onExecute', []),
      );
    } else if (args.length) {
      if (plugin.OnSelectedSubtitle) call(plugin, 'OnSelectedSubtitle', args);
      for (let i = 1; i <= count; i++) {
        const col = core.LAST_CORE_COL_IDX + i;
        const title = checkedString(
          call(plugin, 'GetColumnTitle', [col]),
          128,
          'Column title',
        );
        const size = plugin.GetColumnSize
          ? call(plugin, 'GetColumnSize', [col])
          : 0;
        widths.push(
          Number.isFinite(size)
            ? Math.min(360, Math.max(0, Math.round(size)))
            : 0,
        );
        columns.push([title, cell(col, args, 1024)]);
      }
    }
    return {
      actions,
      status,
      columns,
      widths,
      cueIndex: index === undefined ? null : index + 1,
    };
  };
}
void vssGeneral;
