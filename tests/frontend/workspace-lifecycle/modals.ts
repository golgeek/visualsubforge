import {
  WorkspaceModal,
  type WorkspaceModalIdentity,
} from '../../../src/lib/dialogs/workspace-modal.svelte';

export async function modalCases(passed: (message: string) => void) {
  const assert = (value: unknown, message: string) => {
    if (!value) throw new Error(message);
  };
  function deferred() {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  }
  function fixture(restoreFocus?: () => Promise<void>) {
    const events: string[] = [];
    let hide: ReturnType<typeof deferred> | null = null;
    let restore: ReturnType<typeof deferred> | null = null;
    let diagnostics = false;
    let render: ReturnType<typeof deferred> | null = null;
    let holdRenderWhenActive = true;
    const modal = new WorkspaceModal(
      {
        report(value: unknown) {
          events.push(value instanceof Error ? value.message : String(value));
        },
      },
      {
        occlude: async (value) => {
          events.push(`occlude:${value}`);
          await (value ? hide?.promise : restore?.promise);
        },
        remainingOcclusion: (): boolean => modal.occluding || diagnostics,
        captureFocus: () => () => {
          events.push('focus');
          return restoreFocus?.();
        },
        afterRender: async () => {
          events.push(`render:${modal.active}`);
          if (modal.active === holdRenderWhenActive) await render?.promise;
        },
      },
    );
    return {
      modal,
      events,
      holdRender: (active: boolean) => {
        holdRenderWhenActive = active;
        return (render = deferred());
      },
      holdHide: () => (hide = deferred()),
      holdRestore: () => (restore = deferred()),
      diagnostics: () => {
        diagnostics = true;
      },
    };
  }
  const identities: WorkspaceModalIdentity[] = [
    'styles',
    'fonts',
    'conversion',
    'plugins',
    'settings',
    'resync',
    'text',
    'cueIssues',
  ];
  for (const kind of identities) {
    const f = fixture();
    const hide = f.holdHide();
    const opening = f.modal.open(kind);
    assert(
      f.modal.opening && f.modal.active && !f.modal.identity,
      'Dialog visible before hide acknowledgment',
    );
    await f.modal.open('plugins');
    assert(f.events.length === 1, 'Duplicate admission hid twice');
    hide.resolve();
    await opening;
    assert(
      f.modal.identity === kind && !f.modal.opening,
      'Wrong dialog opened',
    );
    const restore = f.holdRestore();
    const closing = f.modal.close();
    await Promise.resolve();
    await Promise.resolve();
    assert(
      !f.modal.identity && f.modal.active && !f.events.includes('focus'),
      'Closing released gate/focus before restore',
    );
    restore.resolve();
    await closing;
    assert(
      f.events.join(',') ===
        'occlude:true,render:true,occlude:false,render:false,focus',
      'Hide/remove/restore/enable/focus order changed',
    );
    assert(!f.modal.active, 'Close kept gate');
    f.modal.dispose();
  }
  passed(
    'Overlapping authoring and review identities hide before mounting and restore video before enabling/focusing the workspace',
  );
  {
    const f = fixture();
    const hide = f.holdHide();
    const opening = f.modal.open('styles');
    const closing = f.modal.close();
    assert(f.events.length === 1, 'Close raced pending hide');
    hide.resolve();
    await opening;
    await closing;
    assert(
      !f.modal.identity && f.events.includes('occlude:false'),
      'Delayed open revived a closed dialog',
    );
    await f.modal.open('fonts');
    assert(f.modal.identity === 'fonts', 'Close prevented reopening');
    f.diagnostics();
    await f.modal.close();
    assert(f.events.at(-3) === 'occlude:true', 'Diagnostics lost occlusion');
    f.modal.dispose();
  }
  passed(
    'Closing a delayed open waits for hide, prevents revival, permits reopening and preserves diagnostics occlusion',
  );
  {
    const f = fixture();
    const hide = f.holdHide();
    const opening = f.modal.open('styles');
    const closing = f.modal.close();
    hide.reject(new Error('pending hide failed'));
    await Promise.all([opening, closing]);
    assert(
      !f.modal.active &&
        !f.modal.occluding &&
        !f.modal.identity &&
        f.events.includes('pending hide failed') &&
        f.events.includes('occlude:false'),
      'Rejected opening hide left video hidden after close',
    );
    f.modal.dispose();
  }
  passed('Closing during a rejected hide releases the last video request');
  for (const diagnosticsOpen of [false, true]) {
    const f = fixture();
    if (diagnosticsOpen) f.diagnostics();
    await f.modal.open('settings');
    f.events.length = 0;
    const render = f.holdRender(true);
    const closing = f.modal.close();
    render.reject(new Error('layout failed'));
    await closing;
    assert(
      !f.modal.active &&
        !f.modal.occluding &&
        f.events.join(',') ===
          `render:true,occlude:${diagnosticsOpen},layout failed,render:false,focus`,
      'Failed layout must release only the closing overlay and report the error',
    );
    f.modal.dispose();
  }
  passed('Failed close layout reconciles video against the remaining overlays');
  {
    const f = fixture();
    await f.modal.open('settings');
    const render = f.holdRender(false);
    const closing = f.modal.close();
    render.reject(new Error('focus render failed'));
    await closing;
    assert(
      !f.modal.active &&
        !f.modal.occluding &&
        f.events.includes('focus render failed') &&
        !f.events.includes('focus'),
      'Failed focus render must report the error and leave the gate released',
    );
    f.modal.dispose();
  }
  passed(
    'A rejected focus restoration render settles close and reports the failure',
  );
  {
    const f = fixture(async () => {
      throw new Error('focus callback failed');
    });
    await f.modal.open('settings');
    await f.modal.close();
    assert(
      !f.modal.active &&
        !f.modal.occluding &&
        f.events.at(-1) === 'focus callback failed',
      'The rejected focus callback must reach the workspace after closing',
    );
    await f.modal.open('fonts');
    assert(f.modal.identity === 'fonts', 'Focus failure prevented reopening');
    f.modal.dispose();
  }
  passed('A rejected focus callback is reported and another dialog can open');
  {
    const f = fixture();
    await f.modal.open('settings');
    const render = f.holdRender(false);
    const closing = f.modal.close();
    for (let turn = 0; turn < 20 && f.modal.active; turn++)
      await Promise.resolve();
    assert(
      f.events.includes('render:false'),
      'Close did not reach focus restoration',
    );
    await f.modal.open('fonts');
    const count = f.events.length;
    render.reject(new Error('obsolete focus render'));
    await closing;
    assert(
      f.modal.identity === 'fonts' &&
        f.modal.occluding &&
        f.events.length === count,
      'An obsolete close reported an error or changed the replacement dialog',
    );
    f.modal.dispose();
  }
  passed('A new dialog keeps focus and occlusion when an old close rejects');
  for (const active of [true, false]) {
    const f = fixture();
    await f.modal.open('text');
    const reply = f.holdRender(active);
    const close = f.modal.close();
    for (
      let turn = 0;
      turn < 20 && !f.events.includes(`render:${active}`);
      turn++
    )
      await Promise.resolve();
    assert(
      f.events.includes(`render:${active}`),
      'Close did not reach held render',
    );
    f.modal.dispose();
    const count = f.events.length;
    reply.resolve();
    await close;
    assert(
      f.events.length === count,
      'Disposed render continued restoration/focus',
    );
  }
  passed(
    'Disposal during content-removal or enablement rendering prevents subsequent effects',
  );
  for (const point of ['open', 'close'] as const) {
    const f = fixture();
    let pending: Promise<void>;
    let reply: ReturnType<typeof deferred>;
    if (point === 'open') {
      reply = f.holdHide();
      pending = f.modal.open('styles');
    } else {
      await f.modal.open('styles');
      reply = f.holdRestore();
      pending = f.modal.close();
      await Promise.resolve();
      await Promise.resolve();
    }
    f.modal.dispose();
    const count = f.events.length;
    reply.resolve();
    await pending;
    await f.modal.open('fonts');
    await f.modal.close();
    assert(
      !f.modal.active && !f.modal.identity && f.events.length === count,
      'Disposed transition published/focused/sent another command',
    );
  }
  passed(
    'Disposal during hide or restore suppresses all late presentation, focus and follow-up commands',
  );
  {
    const f = fixture();
    const hide = f.holdHide();
    const pending = f.modal.open('styles');
    hide.reject(new Error('hide failed'));
    await pending;
    assert(
      !f.modal.active && !f.modal.identity && f.events.includes('hide failed'),
      'Failed hide kept workspace locked',
    );
    f.modal.dispose();
    const g = fixture();
    await g.modal.open('plugins');
    const restore = g.holdRestore();
    const close = g.modal.close();
    restore.reject(new Error('restore failed'));
    await close;
    assert(
      !g.modal.active &&
        g.events.includes('restore failed') &&
        g.events.at(-1) === 'focus',
      'Failed restore lost error or focus recovery',
    );
    g.modal.dispose();
  }
  passed(
    'Hide/restore failures report errors and release their gates without losing focus recovery',
  );
}
