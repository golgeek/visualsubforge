import { DiagnosticError } from '../ui/error-message';
import { interfaceText } from '../i18n/interface.svelte';
import {
  translationAction,
  type TranslationReply,
  type TranslationKey,
  type TranslationLanguages,
  type Codec,
  type EncodingSample,
  type Cue,
  type DocumentSnapshot,
} from '../client';
import type { DocumentSession } from '../document/document-session.svelte';

export type MemoryOperation = 'create' | 'attach' | 'relocate' | 'detach';
type Job = NonNullable<TranslationReply['job']>;
type Input = {
  key: TranslationKey;
  targetCueId: number | null;
  offset: number;
  selected: number | null;
};
const working = (job: Job) =>
  ['working', 'accepting', 'cancelling'].includes(job.phase);
const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 50));
export function referenceKey(document: DocumentSnapshot): TranslationKey {
  return {
    generation: document.generation,
    revision: document.revision,
    epoch: document.translation?.epoch ?? 0,
  };
}
function same(a: TranslationKey, b: TranslationKey) {
  return (
    a.generation === b.generation &&
    a.revision === b.revision &&
    a.epoch === b.epoch
  );
}

// Transient paging and one serial IPC lifetime. Rust owns every reference and
// accepted context; the latest desired query replaces obsolete interaction state.
export class TranslationSession {
  encoding = $state.raw<{
    samples: EncodingSample[];
    current: Codec;
    guessed: boolean;
    answer: (choice: Codec | null) => void;
  } | null>(null);
  page = $state.raw<Job['page']>(null);
  // The panel unmounts when Issues takes its place. Keep only navigation
  // state, never a hidden query or a copy of the reference rows.
  browse = $state(false);
  raw = $state(false);
  offset = $state(0);
  selected = $state<number | null>(null);
  scrollTop = 0;
  private viewKey = '';
  private memoryGeneration = $state<number | null>(null);
  private cancellingMemory: Promise<number | null> | undefined;
  private actionError = $state.raw<DiagnosticError | null>(null);
  private queryError = $state.raw<DiagnosticError | null>(null);
  // A memory diagnostic can include a private filename. Keep it through a
  // same-target status refresh, never across replacement of the document.
  private get currentActionError() {
    return this.memoryGeneration === null ||
      this.memoryGeneration === this.document.snapshot.generation
      ? this.actionError
      : null;
  }
  get error() {
    return (this.currentActionError ?? this.queryError)?.message ?? '';
  }
  get memoryFailed() {
    return this.memoryGeneration !== null && this.currentActionError !== null;
  }
  dismissMemoryError() {
    if (this.memoryFailed) this.actionError = null;
  }
  get detail() {
    return (this.currentActionError ?? this.queryError)?.detail || undefined;
  }
  loading = $state(false);
  querying = $state(false);
  private alive = true;
  private serial = 0;
  private id: number | null = null;
  private desired: Input | null = null;
  private desiredName = '';
  private published = '';
  private pumpTask: Promise<void> | null = null;
  private mutation = false;
  constructor(
    private document: DocumentSession,
    private send = translationAction,
    visible?: () => boolean,
  ) {
    if (visible) {
      let source = '';
      $effect(() => {
        const { generation, translation } = this.document.snapshot;
        const next = JSON.stringify([
          generation,
          translation?.reference?.path,
          translation?.reference?.sha256,
        ]);
        if (source !== next) {
          source = next;
          this.browse = false;
          this.raw = false;
        }
        if (!visible())
          this.request(this.document.snapshot, null, 0, null, false);
      });
    }
  }

  moveToPage(offset: number) {
    this.offset = offset;
    this.selected = null;
    this.scrollTop = 0;
  }
  show(document: DocumentSnapshot, cue: Cue | undefined, enabled: boolean) {
    const current = referenceKey(document);
    // A text edit needs a fresh revision-checked query. The mounted rows
    // still describe the same immutable source and accepted time interval.
    const key = JSON.stringify([
      current.generation,
      current.epoch,
      this.browse ? null : [cue?.id, cue?.startMs, cue?.endMs],
    ]);
    const sameView = key === this.viewKey;
    if (!sameView) {
      this.viewKey = key;
      this.moveToPage(0);
    }
    const target = this.browse ? null : (cue?.id ?? null);
    // Workspace commands can temporarily disable controls without changing
    // the accepted data. Keep the current read, but never start one while busy.
    if (
      !enabled &&
      sameView &&
      this.desired &&
      same(current, this.desired.key) &&
      this.desired.targetCueId === target &&
      this.desired.offset === this.offset
    )
      return;
    this.request(
      document,
      target,
      this.offset,
      this.selected,
      enabled && (this.browse || !!cue),
      sameView && this.page?.offset === this.offset,
    );
  }
  request(
    document: DocumentSnapshot,
    targetCueId: number | null,
    offset: number,
    selected: number | null,
    active: boolean,
    keepPage = false,
  ) {
    const input =
      active && document.translation?.reference
        ? { key: referenceKey(document), targetCueId, offset, selected }
        : null;
    const name = input ? JSON.stringify(input) : '';
    if (!keepPage && (!input || name !== this.desiredName)) this.page = null;
    if (name === this.desiredName) return;
    // Re-query even if a quick hide/show returns to the same input while
    // the preceding job is still retiring.
    if (input) this.published = '';
    this.desiredName = name;
    this.desired = input;
    if (!this.mutation) ++this.serial;
    this.queryError = null;
    this.startPump();
  }
  private current(serial: number) {
    return this.alive && serial === this.serial;
  }
  private async retire(job?: Job | null) {
    const id = job?.id ?? this.id;
    if (id === null || id === undefined) return;
    let reply = await this.send({ kind: 'cancel', id });
    while (reply.job?.id === id && working(reply.job)) {
      await wait();
      reply = await this.send({ kind: 'view', id });
    }
    if (this.id === id) this.id = null;
  }
  private startPump() {
    if (this.pumpTask || this.mutation || !this.alive) return;
    this.pumpTask = this.pump().finally(() => {
      this.pumpTask = null;
      if (this.alive && !this.mutation && this.desiredName !== this.published)
        this.startPump();
    });
  }
  private async pump() {
    while (
      this.alive &&
      !this.mutation &&
      this.desiredName !== this.published
    ) {
      const serial = this.serial,
        input = this.desired,
        name = this.desiredName;
      this.querying = !!input;
      try {
        await this.retire();
        if (!this.current(serial)) continue;
        if (!input) {
          this.published = '';
          return;
        }
        const status = await this.send({ kind: 'status' });
        await this.retire(status.job);
        if (!this.current(serial)) continue;
        const reply = await this.send({ kind: 'query', ...input, limit: 100 });
        const job = reply.job;
        if (!job)
          throw new DiagnosticError(
            interfaceText().t('translation:missingQuery'),
            null,
          );
        this.id = job.id;
        const final = await this.finish(job, serial);
        if (!this.current(serial)) continue;
        if (!final || final.phase !== 'ready' || !same(final.key, input.key))
          throw new DiagnosticError(
            interfaceText().t(
              final?.phase === 'failed' || final?.error
                ? 'translation:queryFailed'
                : 'translation:queryCancelled',
            ),
            final?.error,
          );
        this.page = final.page;
        this.published = name;
      } catch (error) {
        if (this.current(serial)) {
          this.queryError =
            error instanceof DiagnosticError
              ? error
              : new DiagnosticError(
                  interfaceText().t('translation:queryFailed'),
                  error,
                );
          this.published = name;
        }
      } finally {
        this.querying = false;
      }
    }
    if (!this.alive || !this.desired) await this.retire().catch(() => {});
  }
  private async finish(initial: Job, serial: number): Promise<Job | null> {
    let job: Job | null = initial;
    while (job && working(job) && this.current(serial)) {
      await wait();
      const reply = await this.send({ kind: 'view', id: initial.id });
      job = reply.job;
    }
    if (!this.current(serial)) {
      await this.retire(job);
      return null;
    }
    return job;
  }
  retry() {
    this.published = '';
    this.actionError = this.queryError = null;
    this.startPump();
  }
  cancel() {
    this.encoding?.answer(null);
    ++this.serial;
    this.page = null;
    this.published = this.desiredName;
    if (this.id !== null) {
      const cancelled = this.send({ kind: 'cancel', id: this.id }).catch(
        () => null,
      );
      if (this.mutation && this.memoryGeneration !== null)
        this.cancellingMemory ??= cancelled.then((reply) =>
          reply?.job?.phase === 'cancelling' ? reply.job.id : null,
        );
    }
  }
  private async change(
    operation: (
      key: TranslationKey,
      serial: number,
      expected: DocumentSnapshot,
    ) => Promise<boolean>,
    memory?: MemoryOperation,
  ) {
    if (!this.alive || this.mutation) return false;
    const expected = this.document.snapshot;
    this.memoryGeneration = memory ? expected.generation : null;
    this.mutation = this.loading = true;
    const serial = ++this.serial;
    this.page = null;
    this.actionError = this.queryError = null;
    try {
      if (this.pumpTask) await this.pumpTask;
      const status = await this.send({ kind: 'status' });
      if (!this.current(serial)) return false;
      await this.retire(status.job);
      if (!this.current(serial)) return false;
      if (
        this.document.snapshot !== expected ||
        status.key.generation !== expected.generation ||
        status.key.revision !== expected.revision ||
        (expected.loaded && !same(status.key, referenceKey(expected)))
      )
        throw new DiagnosticError(
          interfaceText().t('translation:targetChanged'),
          null,
        );
      return await operation(status.key, serial, expected);
    } catch (error) {
      if (this.alive)
        this.actionError =
          error instanceof DiagnosticError
            ? error
            : new DiagnosticError(
                interfaceText().t(
                  memory === 'create'
                    ? 'translation:createRefused'
                    : memory === 'relocate'
                      ? 'translation:locateError'
                      : memory === 'attach'
                        ? 'translation:memoryError'
                        : 'translation:updateFailed',
                ),
                error,
              );
      return false;
    } finally {
      this.cancellingMemory = undefined;
      this.loading = this.mutation = false;
      this.published = '';
      if (this.alive) this.startPump();
    }
  }
  load(path: string | null, copy: boolean) {
    return this.change(async (key, serial, expected) => {
      const reply = await this.send(
        path === null
          ? { kind: 'encodings', key }
          : { kind: 'load', key, path, copy },
      ).catch((cause: unknown) => {
        throw new DiagnosticError(
          interfaceText().t('translation:loadFailed'),
          cause,
        );
      });
      if (!reply.job)
        throw new DiagnosticError(
          interfaceText().t('translation:missingLoad'),
          null,
        );
      this.id = reply.job.id;
      let ready = await this.finish(reply.job, serial);
      if (!this.current(serial)) return false;
      if (ready?.phase !== 'ready')
        throw new DiagnosticError(
          interfaceText().t(
            ready?.phase === 'failed' || ready?.error
              ? 'translation:loadFailed'
              : 'translation:loadCancelled',
          ),
          ready?.error,
        );
      if (ready.samples && ready.reference?.decoding) {
        const { codec: current, evidence } = ready.reference.decoding;
        const samples = ready.samples;
        const guessed = evidence === 'ambiguous' || evidence === 'likely';
        const codec = await new Promise<Codec | null>((answer) => {
          this.encoding = { samples, current, guessed, answer };
        });
        this.encoding = null;
        if (!this.current(serial)) return false;
        if (!codec || (path === null && !guessed && codec === current)) {
          await this.retire(ready);
          return false;
        }
        const recoded = await this.send({
          kind: 'recode',
          key,
          id: ready.id,
          codec,
        });
        if (!recoded.job)
          throw new DiagnosticError(
            interfaceText().t('translation:missingLoad'),
            null,
          );
        this.id = recoded.job.id;
        ready = await this.finish(recoded.job, serial);
        if (!this.current(serial)) return false;
        if (ready?.phase !== 'ready')
          throw new DiagnosticError(
            interfaceText().t('translation:encodingFailed'),
            ready?.error,
          );
      }
      // App protects replacement before a copy load; an attachment preserves drafts.
      const accepted = await this.document.changeTranslation(
        { kind: 'accept', id: ready.id, discard: copy },
        expected,
      );
      this.id = null;
      return accepted;
    });
  }
  memory(operation: MemoryOperation, path: string | null) {
    return this.change(async (key, serial, expected) => {
      if (operation === 'detach')
        return this.document.changeTranslation(
          { kind: 'detachMemory', key },
          expected,
        );
      if (!path) return false;
      const { job } = await this.send(
        operation === 'create'
          ? { kind: 'createMemory', path, key }
          : {
              kind: 'loadMemory',
              path,
              key,
              relocate: operation === 'relocate',
            },
      );
      if (!job) throw new Error(interfaceText().t('translation:missingLoad'));
      this.id = job.id;
      const ready = await this.finish(job, serial);
      if (!this.current(serial)) return false;
      if (ready?.phase !== 'ready' || !same(ready.key, key))
        throw new Error(
          ready?.error ?? interfaceText().t('translation:missingLoad'),
        );
      try {
        const accepted = await this.document.changeTranslation(
          { kind: 'accept', id: ready.id, discard: false },
          expected,
        );
        this.id = null;
        return accepted;
      } catch (error) {
        // Only a Cancel acknowledged while this job was still running
        // prevents acceptance. A failed write can also end in 'cancelled'.
        if ((await this.cancellingMemory) === ready.id) return false;
        // Only acceptance can publish a file before its reply is lost.
        if (operation === 'create' && !(error instanceof DiagnosticError))
          throw new DiagnosticError(
            interfaceText().t('translation:createError'),
            error,
          );
        throw error;
      }
    }, operation);
  }
  setLanguages(languages: TranslationLanguages) {
    return this.change((key, _serial, expected) =>
      this.document.changeTranslation(
        { kind: 'setLanguages', key, languages },
        expected,
      ),
    );
  }
  setOffset(offsetMs: number) {
    return this.change((key, _serial, expected) =>
      this.document.changeTranslation(
        { kind: 'setOffset', key, offsetMs },
        expected,
      ),
    );
  }
  detach() {
    return this.change((key, _serial, expected) =>
      this.document.changeTranslation({ kind: 'detach', key }, expected),
    );
  }
  dispose() {
    this.alive = false;
    this.desired = null;
    this.desiredName = '';
    this.cancel();
    void this.retire().catch(() => {});
  }
}
