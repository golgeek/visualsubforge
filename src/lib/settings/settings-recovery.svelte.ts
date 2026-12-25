import { resolveSettings, type SettingsReport } from '../client';

export class SettingsRecovery {
  report = $state.raw<SettingsReport | null>(null);
  dismissed = $state(false);
  requested = false;
  busy = $state(false);
  failed = $state(false);
  resolved = $state(false);

  private layoutWrite: Promise<void> | null = null;
  layoutPendingRestart = $state(false);

  get pendingBeta() {
    return (
      !!this.report?.newBeta && !!this.report.conflicts.length && !this.resolved
    );
  }
  // The layout owner serializes its writes. Check here, after the debounce,
  // so even previously queued geometry cannot replace a migration choice.
  async persistLayout(write: () => Promise<void>) {
    if (this.pendingBeta || this.busy || this.layoutPendingRestart)
      return false;
    try {
      this.layoutWrite = write();
      await this.layoutWrite;
      return true;
    } finally {
      this.layoutWrite = null;
    }
  }

  get blocksUpdates() {
    return !!this.report?.problem || !!this.report?.conflicts.length;
  }
  get showNotice() {
    return !!this.report && !this.dismissed && !this.resolved;
  }
  async apply(choices: string[]) {
    if (!this.report?.token || this.busy || this.resolved) return;
    this.busy = true;
    try {
      // Finish any earlier save before Rust rechecks the reviewed files.
      if (this.layoutWrite) await this.layoutWrite;
      await resolveSettings(this.report.token, choices);
      this.layoutPendingRestart =
        this.report.importsLayout || choices.includes('layout');
      this.resolved = true;
    } catch {
      this.failed = true;
    } finally {
      this.busy = false;
    }
  }
}
