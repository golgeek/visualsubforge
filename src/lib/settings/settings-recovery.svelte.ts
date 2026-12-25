import { resolveSettings, type SettingsReport } from '../client';

export class SettingsRecovery {
  report = $state.raw<SettingsReport | null>(null);
  dismissed = $state(false);
  requested = false;
  busy = $state(false);
  failed = $state(false);
  resolved = $state(false);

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
      await resolveSettings(this.report.token, choices);
      this.resolved = true;
    } catch {
      this.failed = true;
    } finally {
      this.busy = false;
    }
  }
}
