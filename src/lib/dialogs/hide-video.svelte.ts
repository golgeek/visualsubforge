export interface HideVideoEffects {
  occlude: (value: boolean) => Promise<void>;
  remainingOcclusion: () => boolean;
  afterRender: () => Promise<void>;
}

/** One hide/render/restore lifetime. Owners retain content, focus and answers. */
export class HideVideo {
  private phase = $state<'idle' | 'opening' | 'open' | 'closing'>('idle');
  private needsVideoHidden = $state(false);
  get occluding() {
    return this.needsVideoHidden;
  }
  private alive = true;
  private epoch = 0;
  private pendingHide: Promise<void> | null = null;
  constructor(private effects: HideVideoEffects) {}

  get disposed() {
    return !this.alive;
  }
  get active() {
    return this.phase !== 'idle';
  }
  get opening() {
    return this.phase === 'opening';
  }
  get visible() {
    return this.phase === 'open';
  }
  get closing() {
    return this.phase === 'closing';
  }

  async open(
    present: () => void,
    options: { replace?: boolean; overlaps?: () => boolean } = {},
  ): Promise<boolean> {
    if (!this.alive) return false;
    if (this.active && !options.replace)
      throw new Error('A video overlay is already active.');
    const previous = this.phase;
    const epoch = ++this.epoch;
    const previouslyHidden = this.occluding;
    this.phase = 'opening';
    try {
      if (options.overlaps) {
        present();
        await this.effects.afterRender();
        if (!this.current(epoch)) return false;
      }
      this.needsVideoHidden = options.overlaps?.() ?? true;
      if (this.occluding || previouslyHidden) {
        this.pendingHide = this.effects.occlude(
          this.occluding || this.effects.remainingOcclusion(),
        );
        await this.pendingHide;
        if (!this.current(epoch)) return false;
      }
      if (!options.overlaps) present();
      this.phase = 'open';
      return true;
    } catch (error) {
      if (this.current(epoch)) {
        this.needsVideoHidden = previouslyHidden;
        this.phase = previous === 'open' ? 'open' : 'idle';
        throw error;
      }
      return false;
    } finally {
      if (this.current(epoch)) this.pendingHide = null;
    }
  }

  async close(content: {
    hide: () => void;
    restored?: () => void;
    failed: (error: unknown) => void;
    focus?: () => void | Promise<void>;
    // A rejected native reply can leave visibility unknown after returning idle.
    restoreWhenIdle?: boolean;
  }) {
    if (
      !this.alive ||
      (!this.active && !content.restoreWhenIdle) ||
      this.closing
    )
      return;
    const epoch = ++this.epoch;
    this.phase = 'closing';
    let failure: { error: unknown } | undefined;
    try {
      content.hide();
      // A close during opening must follow its outstanding hide reply.
      await this.pendingHide?.catch((error: unknown) => {
        failure = { error };
      });
      if (!this.current(epoch)) return;
      await this.effects.afterRender();
    } catch (error) {
      failure ??= { error };
    }
    if (!this.current(epoch)) return;

    // Even a rejected acknowledgement can leave the native surface hidden.
    const reconcile = this.occluding || content.restoreWhenIdle;
    this.needsVideoHidden = false;
    try {
      if (reconcile)
        await this.effects.occlude(this.effects.remainingOcclusion());
    } catch (error) {
      failure ??= { error };
    }
    if (!this.current(epoch)) return;
    this.pendingHide = null;
    this.phase = 'idle';
    if (failure) content.failed(failure.error);
    else content.restored?.();

    if (content.focus && this.current(epoch)) {
      try {
        // Controls must render their released gate before focus returns.
        await this.effects.afterRender();
        if (this.current(epoch)) await content.focus();
      } catch (error) {
        if (this.current(epoch)) content.failed(error);
      }
    }
  }

  dispose() {
    this.alive = false;
    this.needsVideoHidden = false;
    ++this.epoch;
    this.phase = 'idle';
    this.pendingHide = null;
    // Workspace media teardown owns native cleanup after disposal.
  }
  private current(epoch: number) {
    return this.alive && this.epoch === epoch;
  }
}
