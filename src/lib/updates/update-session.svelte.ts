import type { visualsubforge_updates_ActionFailure as Failure } from '../generated/ipc';
import { diagnosticDetail } from '../ui/error-message';

import {
  checkUpdates,
  setUpdateConsent,
  dismissUpdate,
  openUpdate,
  type UpdateOutcome,
} from '../client';

type ReleaseKey = 'invalidVersion' | 'openFailed' | 'dismissFailed';
function releaseFailure(
  cause: unknown,
  fallback: 'openFailed' | 'dismissFailed',
) {
  const reason = (cause as Partial<Failure> | null)?.kind;
  const key: ReleaseKey =
    reason === 'invalidVersion'
      ? 'invalidVersion'
      : reason === 'storage'
        ? 'dismissFailed'
        : reason === 'browser'
          ? 'openFailed'
          : fallback;
  return { key, detail: diagnosticDetail(cause) };
}

export class UpdateSession {
  result = $state<UpdateOutcome | null>(null);
  checking = $state(false);
  saving = $state(false);
  postponed = $state(false);
  consentError = $state<{ detail: string } | null>(null);
  releaseError = $state<ReturnType<typeof releaseFailure> | null>(null);
  private generation = 0;
  private alive = true;

  constructor(
    private acceptConsent: (enabled: boolean) => void,
    private automaticEnabled: () => boolean,
  ) {}

  async consent(enabled: boolean) {
    if (this.saving) return;
    this.saving = true;
    this.consentError = null;
    try {
      await setUpdateConsent(enabled);
      if (this.alive) this.acceptConsent(enabled);
    } catch (error) {
      if (this.alive) this.consentError = { detail: diagnosticDetail(error) };
    } finally {
      if (this.alive) this.saving = false;
    }
  }

  async check(manual: boolean) {
    if (!manual && (this.checking || this.result || !this.automaticEnabled()))
      return;
    const generation = ++this.generation;
    this.checking = manual;
    this.releaseError = null;
    if (manual) this.result = null;
    try {
      const result = await checkUpdates(manual);
      if (
        generation === this.generation &&
        (manual || this.automaticEnabled()) &&
        result.kind !== 'quiet'
      )
        this.result = result;
    } catch {
      if (generation === this.generation && manual)
        this.result = { kind: 'failed', reason: 'unavailable' };
    } finally {
      if (generation === this.generation) this.checking = false;
    }
  }

  async dismiss() {
    const current = this.result;
    try {
      if (current?.kind === 'available') await dismissUpdate(current.version);
      if (this.alive && this.result === current) {
        this.releaseError = null;
        this.result = null;
      }
    } catch (error) {
      if (this.alive && this.result === current)
        this.releaseError = releaseFailure(error, 'dismissFailed');
    }
  }

  async view() {
    const current = this.result;
    if (current?.kind !== 'available') return;
    try {
      await openUpdate(current.version);
      if (this.alive && this.result === current) this.releaseError = null;
    } catch (error) {
      if (this.alive && this.result === current)
        this.releaseError = releaseFailure(error, 'openFailed');
    }
  }

  dispose() {
    this.alive = false;
    ++this.generation;
  }
}
