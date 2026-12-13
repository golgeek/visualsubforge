import test from 'node:test';
import assert from 'node:assert/strict';
import { shortcutPreset } from './shortcut-settings.ts';
import { routeWorkspaceKey } from './workspace-keys.ts';

type Key = Parameters<typeof routeWorkspaceKey>[0];
type Context = Parameters<typeof routeWorkspaceKey>[1];
const context: Context = {
  editing: false,
  control: false,
  menu: false,
  confirming: false,
  problems: false,
  windows: false,
  available: true,
  canAct: true,
  timing: false,
  paused: true,
};
function route(
  key: string,
  modifiers: Partial<Key> = {},
  state: Partial<Context> = {},
) {
  return routeWorkspaceKey(
    {
      key,
      code: key === ' ' ? 'Space' : key,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
      isComposing: false,
      defaultPrevented: false,
      ...modifiers,
    },
    { ...context, ...state },
  );
}

test('Save works in cue text and custom Save Project shortcuts still dispatch without a menu item', () => {
  assert.deepEqual(
    route(
      's',
      { ctrlKey: true },
      { windows: true, editing: true, cueText: true },
    ),
    { kind: 'action', action: 'save' },
  );
  for (const mac of [true, false]) {
    const event = {
      key: 'p',
      code: 'KeyP',
      ctrlKey: !mac,
      metaKey: mac,
      altKey: true,
      shiftKey: false,
      repeat: false,
      isComposing: false,
      defaultPrevented: false,
    };
    assert.deepEqual(
      routeWorkspaceKey(
        event,
        { ...context, mac },
        {
          preset: 'custom',
          bindings: [
            { action: 'saveProject', mode: 'global', key: 'CmdOrCtrl+Alt+P' },
          ],
        },
      ),
      { kind: 'action', action: 'saveProject' },
    );
  }
});

test('Shift / Align and Delete use distinct native commands and leave plain D to text', () => {
  // Windows also routes a primary accelerator when WebView2 delivers the key.
  const fallback = { windows: true };
  assert.deepEqual(route('d', { ctrlKey: true }, fallback), {
    kind: 'action',
    action: 'shiftCues',
  });
  assert.deepEqual(route('D', { ctrlKey: true, shiftKey: true }, fallback), {
    kind: 'action',
    action: 'deleteCue',
  });
  assert.equal(route('d', { metaKey: true }, { mac: true }), null);
  for (const cueText of [true, false]) {
    const field = { ...fallback, cueText, editing: true };
    assert.equal(route('d', {}, field), null);
    assert.equal(route('D', { shiftKey: true }, field), null);
    assert.equal(route('d', { ctrlKey: true, isComposing: true }, field), null);
    assert.equal(route('d', { ctrlKey: true, altKey: true }, field), null);
  }
});

test('frame steps follow the punctuation produced by the keyboard layout', () => {
  const azertyPeriod = { code: 'Comma', shiftKey: true };
  assert.deepEqual(route('.', azertyPeriod), {
    kind: 'action',
    action: 'nextFrame',
  });
  assert.deepEqual(route(',', { shiftKey: true }), {
    kind: 'action',
    action: 'previousFrame',
  });
  for (const cueText of [false, true])
    assert.equal(route('.', azertyPeriod, { editing: true, cueText }), null);
  assert.equal(route('>', { code: 'Period', shiftKey: true }), null);
});

test('navigation bindings in native menus dispatch from workspace focus and preserve text navigation', () => {
  for (const mac of [false, true]) {
    const mod = mac ? { metaKey: true } : { ctrlKey: true };
    for (const [key, bindingKey, modifiers] of [
      ['ArrowDown', 'CmdOrCtrl+Shift+Down', { ...mod, shiftKey: true }],
      ['ArrowLeft', 'CmdOrCtrl+Left', mod],
      ...(!mac
        ? ([
            ['Home', 'Home', {}],
            ['End', 'Shift+End', { shiftKey: true }],
          ] as const)
        : []),
    ] as const) {
      const event = {
        key,
        code: key,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        repeat: false,
        isComposing: false,
        defaultPrevented: false,
        ...modifiers,
      };
      const shortcuts = {
        preset: 'custom' as const,
        bindings: [
          { action: 'save', mode: 'global' as const, key: bindingKey },
        ],
      };
      for (const editing of [true, false]) {
        assert.deepEqual(
          routeWorkspaceKey(event, { ...context, mac, editing }, shortcuts),
          editing ? null : { kind: 'action', action: 'save' },
        );
      }
    }
  }
  for (const [key, action] of [
    ['ArrowUp', 'previousCue'],
    ['ArrowDown', 'nextCue'],
  ] as const) {
    assert.equal(
      route(key, { altKey: true }, { mac: true, editing: true, cueText: true }),
      null,
    );
    assert.deepEqual(
      route(
        key,
        { altKey: true, metaKey: true },
        { mac: true, editing: true, cueText: true },
      ),
      { kind: 'editing', action },
    );
    for (const mac of [false, true])
      assert.equal(
        route(key, { altKey: true, ctrlKey: true }, { mac, editing: true }),
        null,
      );
    assert.equal(
      route(
        key,
        { altKey: true },
        { mac: true, editing: true, cueText: false },
      ),
      null,
    );
  }
});

test('all bundled presets reserve the new cue-text chord for macOS and preserve custom Alt arrows', () => {
  const down = {
    key: 'ArrowDown',
    code: 'ArrowDown',
    altKey: true,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
    defaultPrevented: false,
  };
  const jump = { kind: 'editing', action: 'nextCue' };
  for (const preset of [
    'current',
    'vsfDefault',
    'visualSubSyncClassic',
  ] as const) {
    const shortcuts = shortcutPreset(preset);
    for (const mac of [true, false]) {
      const field = { ...context, mac, editing: true, cueText: true };
      assert.deepEqual(
        routeWorkspaceKey(down, field, shortcuts),
        mac ? null : jump,
      );
      assert.deepEqual(
        routeWorkspaceKey(
          { ...down, metaKey: mac, ctrlKey: !mac },
          field,
          shortcuts,
        ),
        mac ? jump : null,
      );
      assert.deepEqual(
        routeWorkspaceKey(down, { ...context, mac }, shortcuts),
        jump,
      );
    }
  }
  const custom = {
    preset: 'custom' as const,
    bindings: [{ action: 'nextCue', mode: 'global' as const, key: 'Alt+Down' }],
  };
  assert.equal(
    routeWorkspaceKey(
      down,
      { ...context, mac: true, editing: true, cueText: true },
      custom,
    ),
    null,
  );
  assert.deepEqual(
    routeWorkspaceKey(down, { ...context, mac: true }, custom),
    jump,
  );
});

test('Find and Replace stay distinct from Merge on both platforms', () => {
  for (const modifier of ['ctrlKey', 'metaKey'])
    assert.deepEqual(
      route('f', { [modifier]: true }, { editing: true, windows: true }),
      { kind: 'text', mode: 'find' },
    );
  assert.deepEqual(
    route('f', { ctrlKey: true, shiftKey: true }, { windows: true }),
    {
      kind: 'text',
      mode: 'replace',
    },
  );
  assert.deepEqual(route('f', { metaKey: true, shiftKey: true }), {
    kind: 'text',
    mode: 'replace',
  });
  assert.deepEqual(
    route('h', { ctrlKey: true, shiftKey: true }, { windows: true }),
    { kind: 'action', action: 'mergePrevious' },
  );
  assert.equal(route('h', { metaKey: true }), null);
});

test('composition, consumed keys and modal/menu presentation leave keys alone', () => {
  for (const modifiers of [{ isComposing: true }, { defaultPrevented: true }])
    assert.equal(route('f', { ctrlKey: true, ...modifiers }), null);
  for (const state of [{ menu: true }, { confirming: true }]) {
    assert.equal(route(' ', {}, state), null);
    assert.equal(route('Escape', {}, state), null);
    assert.equal(route('f', { ctrlKey: true }, state), null);
  }
  assert.equal(route('f', { ctrlKey: true, repeat: true }), null);
  assert.equal(
    route('f', { ctrlKey: true, altKey: true }, { windows: true }),
    null,
  );
});

test('F4 opens Issues and routes direction with repeat', () => {
  assert.deepEqual(route('F4', {}, { problems: true }), {
    kind: 'command',
    action: 'nextProblem',
  });
  assert.deepEqual(
    route('F4', { shiftKey: true, repeat: true }, { problems: true }),
    { kind: 'command', action: 'previousProblem' },
  );
  assert.deepEqual(route('F4'), { kind: 'command', action: 'nextProblem' });
  for (const modifier of ['ctrlKey', 'metaKey', 'altKey'])
    assert.equal(route('F4', { [modifier]: true }, { problems: true }), null);
});

test('Enter respects text and controls, while Escape routes back to the waveform', () => {
  assert.deepEqual(route('Enter'), { kind: 'editing', action: 'focusText' });
  assert.equal(route('Enter', {}, { editing: true }), null);
  assert.equal(route('Enter', {}, { control: true }), null);
  assert.deepEqual(route('Escape', {}, { editing: true }), {
    kind: 'editing',
    action: 'focusWaveform',
  });
  assert.deepEqual(route('Escape', {}, { control: true }), {
    kind: 'editing',
    action: 'focusWaveform',
  });
});

test('editing shortcuts route while typing without stealing AltGr', () => {
  const cases = [
    ['ArrowLeft', false, 'seekBack'],
    ['ArrowRight', true, 'seekForwardFar'],
    ['ArrowUp', false, 'previousCue'],
    ['ArrowDown', false, 'nextCue'],
    [' ', false, 'play'],
  ] as const;
  for (const [key, shiftKey, action] of cases)
    assert.deepEqual(
      route(key, { altKey: true, shiftKey }, { editing: true }),
      { kind: 'editing', action },
    );
  assert.equal(
    route(
      'ArrowLeft',
      { altKey: true, ctrlKey: true },
      { editing: true, windows: true },
    ),
    null,
  );
});

test('Windows shortcuts dispatch workspace actions and consume unavailable media open', () => {
  assert.deepEqual(
    route('s', { ctrlKey: true }, { windows: true, editing: true }),
    { kind: 'action', action: 'save' },
  );
  assert.deepEqual(
    route(
      'Enter',
      { ctrlKey: true, altKey: true },
      { windows: true, editing: true },
    ),
    { kind: 'action', action: 'play' },
  );
  assert.deepEqual(
    route('o', { ctrlKey: true }, { windows: true, available: false }),
    { kind: 'consume' },
  );
  assert.deepEqual(
    route(
      'o',
      { ctrlKey: true, shiftKey: true },
      { windows: true, available: false },
    ),
    { kind: 'action', action: 'openSubtitles' },
  );
  assert.equal(
    route('z', { ctrlKey: true }, { windows: true, editing: true }),
    null,
  );
  assert.equal(route('s', { ctrlKey: true }), null);
});

test('plain Space starts held timing only when playing in timing mode', () => {
  assert.deepEqual(route(' '), { kind: 'action', action: 'play' });
  assert.deepEqual(route(' ', {}, { timing: true, paused: true }), {
    kind: 'action',
    action: 'play',
  });
  assert.deepEqual(route(' ', {}, { timing: true, paused: false }), {
    kind: 'held',
  });
  assert.deepEqual(
    route(' ', { repeat: true }, { timing: true, paused: false }),
    { kind: 'consume' },
  );
  assert.deepEqual(route(' ', {}, { canAct: false }), { kind: 'consume' });
  assert.equal(route(' ', {}, { editing: true }), null);
  assert.equal(route(' ', {}, { control: true }), null);
  assert.equal(route(' ', { shiftKey: true }), null);
});

test('palette works while typing; question-mark help stays outside text input', () => {
  assert.deepEqual(route('k', { ctrlKey: true }, { editing: true }), {
    kind: 'browser',
    mode: 'commands',
  });
  assert.deepEqual(route('k', { metaKey: true }), {
    kind: 'browser',
    mode: 'commands',
  });
  assert.deepEqual(route('?', { shiftKey: true }), {
    kind: 'browser',
    mode: 'shortcuts',
  });
  assert.equal(route('?', { shiftKey: true }, { editing: true }), null);
  assert.equal(route('k', { ctrlKey: true }, { confirming: true }), null);
});

test('edge shortcuts commit pending text, round once and reject a changed selection', async () => {
  const { editingKey } = await import('./workspace-keys.ts');
  type Owners = Parameters<typeof editingKey>[1];
  const calls: unknown[] = [];
  let switchSelection = false;
  const subtitles = {
    selected: 1,
    snapshot: { generation: 3, format: { timeStepMs: 10 } },
    cue: { startMs: 1000, endMs: 3000 },
    start: '',
    end: '',
    async apply(session?: null) {
      calls.push(session === null ? ['edge', this.start, this.end] : 'draft');
      if (switchSelection) this.selected = 2;
      return true;
    },
  };
  const owners = {
    workspace: {
      canAct: true,
      disposed: false,
      task: async (operation: () => Promise<void>) => operation(),
    },
    gestures: { cancelHeld() {} },
    media: {
      get settledPosition() {
        return this.status.positionSeconds;
      },
      status: {
        loaded: true,
        seeking: false,
        positionSeconds: 2.345,
        session: 4,
      },
    },
    subtitles,
    menu: false,
    waveformGesture: false,
  } as unknown as Owners;
  await editingKey('setStart', owners);
  assert.deepEqual(calls, ['draft', ['edge', '00:00:02,350', '']]);
  calls.length = 0;
  switchSelection = true;
  await editingKey('setEnd', owners);
  assert.deepEqual(calls, ['draft']);
  switchSelection = false;
  owners.media.status.positionSeconds = 0.5;
  await assert.rejects(
    editingKey('setEnd', owners),
    /start must be before the end/,
  );
  assert.equal(calls.filter((call) => Array.isArray(call)).length, 0);
});

test('replay starts one explicit run two seconds back and follows only its current acknowledgement', async () => {
  const { editingKey } = await import('./workspace-keys.ts');
  type Owners = Parameters<typeof editingKey>[1];
  for (const outcome of ['accepted', 'rejected', 'replaced'] as const) {
    const calls: unknown[] = [];
    const media = {
      pending: false,
      get settledPosition() {
        return this.status.positionSeconds;
      },
      status: { loaded: true, positionSeconds: 1.5, session: 7, paused: true },
      async command(action: unknown) {
        calls.push(action);
        if (outcome === 'replaced')
          this.status = { ...this.status, session: 8 };
        return outcome !== 'rejected';
      },
    };
    await editingKey('replay', {
      workspace: {
        canAct: true,
        disposed: false,
        task: async (operation: () => Promise<void>) => operation(),
      },
      gestures: { cancelHeld() {} },
      media,
      timeline: { resumeFollowing: () => calls.push('follow') },
      menu: false,
      waveformGesture: false,
    } as unknown as Owners);
    assert.deepEqual(calls, [
      {
        kind: 'startRun',
        start: 0,
        end: null,
        looping: false,
        audition: 'whole',
      },
      ...(outcome === 'accepted' ? ['follow'] : []),
    ]);
  }
});

test('clipboard shortcuts require cue focus, consume repeats and busy presses, and ignore handled keys, composition and modals', () => {
  for (const mac of [true, false]) {
    for (const [key, action] of [
      ['c', 'copyCues'],
      ['v', 'pasteCues'],
    ] as const) {
      const mod = mac ? { metaKey: true } : { ctrlKey: true };
      const focus = { mac, clipboardFocus: true };
      assert.deepEqual(route(key, mod, focus), { kind: 'action', action });
      for (const state of [
        { clipboardFocus: false },
        { editing: true },
        { control: true },
        { confirming: true },
        { menu: true },
      ])
        assert.equal(route(key, mod, { ...focus, ...state }), null);
      for (const event of [
        { isComposing: true },
        { defaultPrevented: true },
        { shiftKey: true },
      ])
        assert.equal(route(key, { ...mod, ...event }, focus), null);
      assert.deepEqual(route(key, { ...mod, repeat: true }, focus), {
        kind: 'consume',
      });
      assert.deepEqual(route(key, mod, { ...focus, canAct: false }), {
        kind: 'consume',
      });
    }
  }
});
