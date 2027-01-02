import { interfaceText } from '../i18n/interface.svelte';
import { DiagnosticError, errorMessage } from '../ui/error-message';
import { hasProjectExtension } from '../start/file-kinds';
import {
  projectDefaults,
  type CreateChoice,
  type CreateProjectPrompt,
} from './create-project';
import {
  chooseFile,
  defaultProjectFolder,
  createProject,
  openProject,
  attachProject,
  abortProjectRestore,
  detachProject,
  saveProject,
  projectRestoreMediaMarkers,
  projectSubtitleReference,
  restoreScenes,
  finishExit,
  type ProjectAttachment,
  type SaveProjectRequest,
  type MarkerStatus,
  type DocumentSnapshot,
  type ProjectOptions,
  type ProjectReferenceIssue,
  type ProjectMediaChoice,
  type ProjectReferenceOverride,
} from '../client';
import { stlLive } from '../authoring/stl-live.svelte';
import type { ReplacementScope } from '../document/unsaved-changes';
import type { DocumentSession } from '../document/document-session.svelte';
import type {
  MediaSession,
  MarkerDiscard,
} from '../media/media-session.svelte';
import type {
  ProjectExitChoice,
  ProjectSaveFailure,
} from './ProjectSaveFailureDialog.svelte';

function describeIssue(
  issue: Pick<ProjectReferenceIssue, 'reason' | 'message'>,
  hasSourceLanguage = false,
) {
  const ui = interfaceText();
  const key =
    issue.reason === 'referenceChanged' && hasSourceLanguage
      ? 'issue_referenceChangedWithLanguage'
      : (`issue_${issue.reason}` as const);
  const known = ui.exists(`project:${key}`);
  const message = known
    ? ui.getFixedT(null, 'project')(key)
    : ui.t('project:issue_unknown');
  const detail =
    [
      'referenceUnavailable',
      'originalUnavailable',
      'packageUnavailable',
      'mediaUnavailable',
      'verificationFailed',
    ].includes(issue.reason) || !known
      ? issue.message
      : undefined;
  return detail ? { message, detail } : { message };
}

const client = {
  chooseFile,
  createProject,
  openProject,
  attachProject,
  abortProjectRestore,
  detachProject,
  saveProject,
  projectSubtitleReference,
  restoreScenes,
  finishExit,
};
export type Replacement =
  'open' | 'close' | 'recover' | 'extract' | 'review' | 'compare';
export type ReferencePrompt = {
  project: string;
  from: string | null;
  to: string | null;
  action: Replacement | 'save' | 'quit';
  canKeep: boolean;
  omitMarkers?: boolean;
  differentMedia?: string | null;
  writesSubtitles?: boolean;
  copy?: boolean;
  sharesSubtitle?: boolean;
  savedSubtitles?: string;
};
export type ReferenceChoice = 'keep' | 'detach' | 'quit' | 'cancel';
export interface ProjectWorkspace {
  read(): { mediaPath: string; hardware: boolean; options: ProjectOptions };
  beginRestore(): void;
  mediaOpened(mediaPath: string): void;
  restoreOptions(
    options: ProjectOptions,
    check?: () => void,
  ): void | Promise<void>;
  restoreScenes(session: number, generation: number): void;
  detachLayout?(check: () => void): Promise<void>;
  refreshMarkers?(attaching?: boolean): Promise<MarkerStatus | null>;
  markersDirty?(): boolean;
  reviewEncoding?(): Promise<void>;
  protect(
    saveContext: () => Promise<boolean>,
    onDiscard?: () => void,
    markers?: boolean,
    scope?: ReplacementScope,
  ): Promise<boolean>;
  confirmReference(prompt: ReferencePrompt): Promise<ReferenceChoice>;
  referenceIssue?(
    issue: ProjectReferenceIssue,
  ): Promise<'cancel' | 'choose' | 'reload' | 'skip'>;
  createProject(prompt: CreateProjectPrompt): Promise<CreateChoice>;
  saveFailed(failure: ProjectSaveFailure): Promise<ProjectExitChoice>;
  notify(message: string): void;
}

// Rust owns the attachment token/baseline. This projection is adopted only after
// a complete restore/save. A failed open cannot autosave the old project path.
export class ProjectWorkflow {
  get studioDirty() {
    return stlLive.changed(this.document, this.document.snapshot);
  }
  private attachment = $state.raw<ProjectAttachment | null>(null);
  release = $state.raw<ProjectOptions['release']>(null);
  private savedRelease = $state.raw<ProjectOptions['release']>(null);
  // Recipes are tiny and ordered. Compare values, since the dialog returns a fresh object.
  get releaseDirty(): boolean {
    return (
      !!this.path &&
      JSON.stringify(this.release) !== JSON.stringify(this.savedRelease)
    );
  }
  discardRelease() {
    this.release = this.savedRelease;
  }
  private savedSubtitle = $state<string | null>(null);
  private savedStudio = $state(false);
  // The project verifies the working file's bytes, not just its placements.
  get bindsStudioText() {
    return (
      !!this.path &&
      this.savedStudio &&
      this.document.snapshot.path === this.savedSubtitle
    );
  }
  get referenceChanged() {
    return (
      !!this.attachment &&
      (this.document.snapshot.path !== this.savedSubtitle ||
        (this.token === this.unconfirmedSaveToken && this.media.status.loaded))
    );
  }
  private alive = true;
  private operation = 0;
  private unconfirmedSaveToken: number | null = null;
  private document: DocumentSession;
  private media: MediaSession;
  private workspace: ProjectWorkspace;
  private client: typeof client;

  constructor(
    document: DocumentSession,
    media: MediaSession,
    workspace: ProjectWorkspace,
    api = client,
  ) {
    this.document = document;
    this.media = media;
    this.workspace = workspace;
    this.client = api;
  }
  get token() {
    return this.attachment?.token ?? null;
  }
  get path() {
    return this.attachment?.path ?? null;
  }
  private check(operation: number, session?: number) {
    if (!this.alive || operation !== this.operation)
      throw new Error(interfaceText().t('project:cancelled'));
    if (session !== undefined && this.media.status.session !== session)
      throw new Error(interfaceText().t('project:mediaChanged'));
  }
  private async waitForCueCommit() {
    const operation = this.operation;
    const session = this.media.status.session;
    if (!(await this.document.waitForCommit()))
      throw new Error(interfaceText().t('project:editPending'));
    this.check(operation, session);
  }
  async protectMediaChanges(saveProjectToReplace?: () => Promise<boolean>) {
    if (this.document.committing) await this.waitForCueCommit();
    const session = this.media.status.session;
    const markers = await this.workspace.refreshMarkers?.();
    // A standalone media change preserves subtitles. Opening another project
    // replaces the whole workspace and always runs the document/draft guard.
    if (
      !saveProjectToReplace &&
      !markers?.dirty &&
      !this.document.snapshot.projectRulesDirty &&
      !this.studioDirty &&
      !this.releaseDirty
    )
      return { discard: null };
    let discard: MarkerDiscard | null = null;
    const proceed = await this.workspace.protect(
      saveProjectToReplace ?? (() => this.save(false)),
      () => {
        if (markers?.dirty) discard = { session, revision: markers.revision };
      },
      markers?.dirty,
      saveProjectToReplace ? 'replace' : 'media',
    );
    return proceed ? { discard } : false;
  }
  async restoreMediaMarkers() {
    const token = this.token;
    if (token === null) return;
    const operation = this.operation;
    const session = this.media.status.session;
    await this.media.waitUntilLoaded(session);
    this.check(operation, session);
    await projectRestoreMediaMarkers(token, session);
    this.check(operation, session);
    await this.workspace.refreshMarkers?.(true);
    await this.refreshMediaHistory();
  }
  async refreshMediaHistory() {
    if (this.document.snapshot.canUndo || this.document.snapshot.canRedo)
      await this.document.command({ kind: 'status' }, { preserveDraft: true });
  }
  async detach() {
    const operation = ++this.operation;
    if (this.alive) {
      if (this.document.committing) await this.waitForCueCommit();
      const detached = await this.client.detachProject();
      this.check(operation);
      // Replacing media also retires its marker history when no project is attached.
      if (!detached && !this.attachment) {
        await this.refreshMediaHistory();
        return;
      }
      this.attachment = null;
      this.release = this.savedRelease = null;
      await this.workspace.refreshMarkers?.();
      if (
        this.document.snapshot.projectRulesDirty ||
        this.document.snapshot.canUndo ||
        this.document.snapshot.canRedo
      )
        await this.document.command({ kind: 'status' });
      this.check(operation);
      await this.workspace.detachLayout?.(() => this.check(operation));
      this.check(operation);
    }
  }
  async keepForExtractionMedia(path: string) {
    const attached = this.attachment;
    if (!attached) return false;
    const operation = this.operation;
    const reference = await this.client.projectSubtitleReference(
      attached.token,
      this.document.snapshot.path,
      path,
    );
    this.check(operation);
    if (!reference.hasMedia || !reference.differentMedia) return true;
    await this.detach();
    return false;
  }
  async replaceSubtitle(
    action: Replacement,
    to: string | null,
    media: string | null,
    protect: () => Promise<boolean>,
  ): Promise<boolean> {
    if (this.document.committing) await this.waitForCueCommit();
    const attached = this.attachment;
    let choice: ReferenceChoice = 'keep';
    if (attached) {
      const operation = this.operation;
      const ref = await this.client.projectSubtitleReference(
        attached.token,
        to,
        media,
      );
      this.check(operation);
      const differentMedia =
        ref.differentMedia && (action !== 'extract' || ref.hasMedia);
      if (
        ref.changed ||
        differentMedia ||
        action === 'recover' ||
        action === 'extract' ||
        (action === 'close' && !ref.hasMedia)
      ) {
        const canKeep = !differentMedia && (action !== 'close' || ref.hasMedia);
        choice = await this.workspace.confirmReference({
          project: attached.path,
          from: ref.from,
          to,
          action,
          canKeep,
          differentMedia: differentMedia ? media : null,
        });
        this.check(operation);
        if (choice !== 'detach' && !(canKeep && choice === 'keep'))
          return false;
      }
    }
    // A cancelled dirty-document prompt must also preserve the attachment.
    if (!(await protect()) || !this.alive) return false;
    if (choice === 'detach') await this.detach();
    return this.alive;
  }
  async open() {
    const operation = ++this.operation;
    this.check(operation);
    const path = await this.client.chooseFile('project', this.path);
    this.check(operation);
    if (!path) return;
    return this.openAt(operation, path);
  }
  async openPath(path: string) {
    return this.openAt(++this.operation, path);
  }
  private async openAt(operation: number, path: string) {
    this.check(operation);
    // Validate references before the user discards or saves the active draft.
    let reference: ProjectReferenceOverride | null = null;
    let review: { path: string | null; end: boolean } | null = null;
    let media: ProjectMediaChoice = null;
    let stagedToken: number | null = null;
    let originalSession = this.media.status.session;
    let originalGeneration: number | null = null;
    let completed = false;
    let replacingMedia = false;
    let restoreBegan = false;
    const beginRestore = () => {
      if (restoreBegan) return;
      restoreBegan = true;
      this.workspace.beginRestore();
    };
    const prepare = async () => {
      while (true) {
        const project = await this.client.openProject(
          path,
          reference,
          review,
          media,
        );
        if (project.token) stagedToken = project.token;
        this.check(operation);
        if (project.mediaIssue) {
          const issue = project.mediaIssue;
          const diagnostic = describeIssue(issue);
          if (!this.workspace.referenceIssue)
            throw new DiagnosticError(diagnostic.message, diagnostic.detail);
          const answer = await this.workspace.referenceIssue({
            path: issue.path,
            reason: issue.reason,
            ...diagnostic,
            canReload: !!issue.identity,
            media: true,
          });
          this.check(operation);
          if (answer === 'cancel') return null;
          if (answer === 'skip') media = { kind: 'skip' };
          else if (answer === 'reload' && issue.identity)
            media = {
              kind: 'confirm',
              path: issue.path,
              identity: issue.identity,
            };
          else {
            const path = await this.client.chooseFile('media', issue.path);
            this.check(operation);
            if (path) media = { kind: 'inspect', path };
          }
          continue;
        }
        const issue = project.reviewIssue
          ? { ...project.reviewIssue, reviewOriginal: true }
          : project.referenceIssue;
        if (!issue) {
          if (project.mediaPath && !this.media.status.available)
            throw new Error(interfaceText().t('project:playbackRequired'));
          return project;
        }
        const diagnostic = describeIssue(
          issue,
          !!project.translation?.languages?.source,
        );
        if (!this.workspace.referenceIssue)
          throw new DiagnosticError(diagnostic.message, diagnostic.detail);
        const choice = await this.workspace.referenceIssue({
          ...issue,
          ...diagnostic,
        });
        this.check(operation);
        if (choice === 'cancel') return null;
        if (project.reviewIssue) {
          if (choice === 'reload') review = { path: null, end: true };
          else {
            const path = await this.client.chooseFile(
              project.review?.package ? 'reviewPackage' : 'subtitles',
              issue.path,
            );
            this.check(operation);
            if (path) review = { path, end: false };
          }
          continue;
        }
        if (choice === 'reload' && issue.canReload)
          reference = { path: reference?.path ?? null, reload: true };
        else {
          const selected = await this.client.chooseFile(
            'subtitles',
            issue.path,
          );
          this.check(operation);
          if (selected) reference = { path: selected, reload: false };
        }
      }
    };
    try {
      let project = await prepare();
      if (!project) return;
      let restage = false;
      const approval = await this.protectMediaChanges(async () => {
        restage = await this.saveAt(operation, false, true);
        return restage;
      });
      this.check(operation);
      if (!approval) return;
      // Saving the current project invalidates staged tokens. Revalidate the next
      // project's references before replacing any current workspace state.
      if (restage) {
        project = await prepare();
        if (!project) return;
      }
      originalSession = this.media.status.session;
      originalGeneration = this.document.snapshot.generation;
      this.attachment = null;
      this.release = this.savedRelease = null;

      let session = this.media.status.session;
      if (project.mediaPath) {
        replacingMedia = true;
        if (
          !(await this.media.command(
            {
              kind: 'open',
              path: project.mediaPath,
              hardware: this.workspace.read().hardware,
            },
            approval.discard,
          ))
        )
          return;
        this.check(operation);
        beginRestore();
        this.workspace.mediaOpened(project.mediaPath);
        session = this.media.status.session;
        await this.media.waitUntilLoaded(session);
      } else if (this.media.status.available) {
        replacingMedia = true;
        if (!(await this.media.command({ kind: 'close' }, approval.discard)))
          return;
        this.check(operation);
        beginRestore();
        session = this.media.status.session;
      }
      this.check(operation, session);
      if (
        replacingMedia &&
        (this.document.snapshot.canUndo || this.document.snapshot.canRedo)
      ) {
        if (
          !(await this.document.command(
            { kind: 'status' },
            { preserveDraft: true },
          ))
        )
          return;
        this.check(operation, session);
      }
      if (project.subtitlePath) {
        if (
          !(await this.document.command(
            project.subtitleEncoding
              ? {
                  kind: 'changeEncoding',
                  change: {
                    kind: 'project',
                    path: project.subtitlePath,
                    discard: true,
                    encoding: project.subtitleEncoding,
                  },
                }
              : {
                  kind: 'open',
                  path: project.subtitlePath,
                  discard: true,
                },
          ))
        )
          return;
      } else if (this.document.snapshot.loaded) {
        if (!(await this.document.command({ kind: 'close', discard: true })))
          return;
      }
      this.check(operation, session);
      if (project.mediaPath && project.scenes?.mode === 'visual') {
        const generation = await this.client.restoreScenes(
          project.mediaPath,
          session,
          project.scenes,
        );
        this.check(operation, session);
        this.workspace.restoreScenes(session, generation);
      }
      if (
        project.mediaPath &&
        !(await this.media.command({
          kind: 'seek',
          seconds: Math.min(
            project.positionSeconds,
            this.media.status.durationSeconds ?? project.positionSeconds,
          ),
        }))
      )
        return;
      this.check(operation, session);
      const attached = await this.client.attachProject(
        project.token,
        session,
        this.document.snapshot,
      );
      this.check(operation, session);
      this.unconfirmedSaveToken = media ? attached.token : null;
      await this.workspace.refreshMarkers?.(true);
      this.check(operation, session);
      if (!(await this.document.command({ kind: 'status' }))) return;
      this.check(operation, session);
      await this.workspace.restoreOptions(project.options, () =>
        this.check(operation, session),
      );
      this.check(operation, session);
      stlLive.restore(this.document, this.document.snapshot, project.stl);
      this.savedStudio = !!project.stl;
      this.savedSubtitle = project.subtitlePath;
      this.release = this.savedRelease = project.options.release ?? null;
      this.attachment = attached;
      completed = true;
      this.workspace.notify(
        !project.mediaPath
          ? interfaceText().t('project:subtitlesRestored')
          : project.scenes?.mode === 'keyframes'
            ? interfaceText().t('project:skippedMarkers')
            : interfaceText().t('project:restored'),
      );
    } finally {
      if (!completed && stagedToken !== null && this.alive) {
        const state = await this.client.abortProjectRestore(
          stagedToken,
          originalSession,
          originalGeneration,
        );
        this.check(operation);
        this.attachment = state.attachment;
        if (media && state.attachment?.token === stagedToken)
          this.unconfirmedSaveToken = stagedToken;
        if (replacingMedia && state.session !== originalSession) {
          beginRestore();
          if (this.media.status.session !== state.session) {
            await this.media.command({ kind: 'status' });
            this.check(operation);
          }
          await this.refreshMediaHistory();
          this.check(operation, state.session);
        }
        if (state.attachment?.token === stagedToken) {
          await this.workspace.refreshMarkers?.(true);
          this.check(operation, state.session);
        }
        if (!state.attachment && originalGeneration !== null) {
          await this.workspace.detachLayout?.(() => this.check(operation));
        }
      }
    }
  }
  async saveView() {
    if (!this.path) throw new Error(interfaceText().t('project:saveFirst'));
    return this.patchProject('layoutOnly');
  }
  private async patchProject(kind: 'layoutOnly' | 'encodingOnly') {
    const attachment = this.attachment;
    if (!attachment) return false;
    const outcome = await this.client.saveProject({
      ...this.workspaceInput(this.media.status.session),
      path: attachment.path,
      token: attachment.token,
      [kind]: true,
    });
    if (
      !this.alive ||
      this.attachment !== attachment ||
      outcome.kind !== 'saved'
    )
      return false;
    if (this.unconfirmedSaveToken === attachment.token)
      this.unconfirmedSaveToken = outcome.attachment.token;
    this.attachment = outcome.attachment;
    return true;
  }
  async save(as: boolean) {
    const operation = ++this.operation;
    if (!this.path) return this.createAt(operation);
    return this.saveAt(operation, as, true);
  }
  // The standalone choice belongs to the open file in this window. A new
  // generation (including reopening the same path) gets its own choice.
  private standalone = $state.raw<{ generation: number; path: string } | null>(
    null,
  );
  private needsProject(
    markers = this.workspace.markersDirty?.(),
    includeRelease = true,
  ) {
    const doc = this.document.snapshot;
    return !!(
      markers ||
      doc.projectRulesDirty ||
      doc.groupsDirty ||
      this.studioDirty ||
      (includeRelease && this.releaseDirty) ||
      doc.translation?.dirty ||
      doc.review?.dirty
    );
  }
  get standaloneSave() {
    const doc = this.document.snapshot;
    return (
      !this.path &&
      this.standalone?.generation === doc.generation &&
      this.standalone.path === doc.path &&
      !doc.requiresSaveAs &&
      !this.needsProject()
    );
  }
  private async needsEncodingReview() {
    const { dirty, decoding } = this.document.snapshot;
    if (
      !this.workspace.reviewEncoding ||
      (!dirty && !this.document.dirty) ||
      (decoding?.evidence !== 'likely' && decoding?.evidence !== 'ambiguous')
    )
      return false;
    if (await this.document.apply()) await this.workspace.reviewEncoding();
    return true;
  }
  async saveSubtitles(as: boolean): Promise<boolean> {
    if (await this.needsEncodingReview()) return false;
    if (this.savedStudio && this.token !== null) {
      const token = this.token;
      const plan = await this.document.prepareSave(as);
      if (!plan || token !== this.token) return false;
      const reference = await this.client.projectSubtitleReference(
        token,
        plan.destination,
        null,
      );
      if (token !== this.token || plan.document !== this.document.snapshot)
        return false;
      if (!reference.changed) {
        if (!this.bindsStudioText || plan.document.requiresSaveAs)
          throw new Error(interfaceText().t('project:collision'));
        return this.save(false);
      }
      if (!(await plan.publish())) return false;
    } else if (!(await this.document.save(as))) return false;
    const { generation, path } = this.document.snapshot;
    if (
      this.path &&
      path &&
      path === this.savedSubtitle &&
      this.document.snapshot.decoding?.evidence === 'confirmed'
    ) {
      try {
        if (!(await this.patchProject('encodingOnly'))) return false;
      } catch {
        this.workspace.notify(interfaceText().t('project:encodingPending'));
        return false;
      }
    }
    if (!this.path && path) this.standalone = { generation, path };
    this.workspace.notify(interfaceText().t('project:subtitleSuccess'));
    return true;
  }
  saveWorkspace() {
    return this.saveWorkspaceAt(++this.operation, this.needsProject());
  }
  private async saveWorkspaceAt(
    operation: number,
    needsProject: boolean,
    quit?: () => void,
  ) {
    if (this.path)
      return this.saveAt(operation, false, true, quit ? 'quit' : 'save', quit);
    if (!needsProject && this.standaloneSave) return this.saveSubtitles(false);
    return this.createAt(operation, !needsProject);
  }
  private workspaceInput(session: number) {
    const current = this.workspace.read();
    return {
      mediaPath: this.media.status.loaded ? current.mediaPath : null,
      subtitlePath: this.document.snapshot.path,
      session,
      positionSeconds: this.media.projectPosition ?? 0,
      options: this.release
        ? { ...current.options, release: this.release }
        : current.options,
    };
  }
  private async createAt(operation: number, allowStandalone = false) {
    if (await this.needsEncodingReview()) return false;
    if (this.document.committing) await this.waitForCueCommit();
    this.check(operation);
    const opening = this.document.snapshot;
    let expected = opening;
    const session = this.media.status.session;
    if (!this.media.status.loaded && !opening.loaded) return false;
    const defaults = projectDefaults(opening, this.workspace.read().mediaPath);
    if (!defaults.folder) {
      defaults.folder = await defaultProjectFolder();
      this.check(operation, session);
      if (opening !== this.document.snapshot)
        throw new Error(interfaceText().t('project:workChanged'));
    }
    let partial: { path: string; revision: number } | null = null;
    let omitted = false;
    const choice = await this.workspace.createProject({
      allowStandalone:
        allowStandalone && opening.loaded && !this.needsProject(),
      ...defaults,
      writesSubtitles: opening.dirty || this.document.dirty,
      submit: async (names, omitMarkersFor) => {
        this.check(operation, session);
        if (expected !== this.document.snapshot || this.attachment)
          throw new Error(interfaceText().t('project:documentChanged'));
        if (!partial && !(await this.document.apply()))
          throw new Error(
            this.document.editError || interfaceText().t('project:draftFailed'),
          );
        this.check(operation, session);
        const version = this.document.snapshot;
        if (
          version.generation !== opening.generation ||
          (partial && version.revision !== partial.revision)
        )
          throw new Error(interfaceText().t('project:documentChanged'));
        expected = version;
        const stl = stlLive.project(this.document, version);
        const outcome = await this.client.createProject({
          ...names,
          generation: opening.generation,
          revision: version.revision,
          workspace: {
            ...this.workspaceInput(session),
            ...(stl ? { stl } : {}),
            omitMarkersFor: omitMarkersFor ?? null,
            subtitlePath: partial?.path ?? opening.path,
          },
        });
        this.check(operation, session);
        if (outcome.kind === 'markerMediaChanged') return outcome;
        omitted = !!omitMarkersFor && outcome.kind === 'created';
        if (outcome.kind !== 'nothingWritten') {
          if (outcome.kind === 'created') {
            this.attachment = outcome.attachment;
            stlLive.published(this.document, version, stl);
            this.savedStudio = !!stl;
            this.standalone = null;
          } else
            partial = {
              path: outcome.subtitlePath,
              revision: version.revision,
            };
          try {
            await this.document.command({ kind: 'status' });
            expected = this.document.snapshot;
            if (outcome.kind === 'created') {
              this.savedSubtitle = expected.path;
              this.savedRelease = this.release;
            }
            const markers = await this.workspace.refreshMarkers?.();
            if (markers && !markers.dirty) omitted = false;
          } catch (error) {
            this.check(operation, session);
            // Publication is known even if the follow-up status read fails.
            if (outcome.kind === 'subtitleSavedProjectFailed')
              return {
                ...outcome,
                error: outcome.error + ' · ' + errorMessage(error),
              };
            this.workspace.notify(
              interfaceText().t('project:createdRefreshFailed', {
                detail: errorMessage(error),
              }),
            );
            return outcome;
          }
          this.check(operation, session);
          if (outcome.kind === 'created')
            this.workspace.notify(
              omitted
                ? interfaceText().t('project:createdWithoutScenes')
                : interfaceText().t('project:created', {
                    path: outcome.attachment.path,
                  }),
            );
        }
        return outcome;
      },
    });
    this.check(operation, session);
    if (choice === 'standalone') {
      if (
        !allowStandalone ||
        partial ||
        this.attachment ||
        this.needsProject() ||
        expected !== this.document.snapshot
      )
        throw new Error(interfaceText().t('project:workChanged'));
      return this.saveSubtitles(!expected.path);
    }
    return choice === 'created' && !omitted;
  }
  private async saveAt(
    operation: number,
    as: boolean,
    saveSubtitles: boolean,
    purpose: 'save' | 'quit' | 'discard' = 'save',
    onQuitWithoutSaving?: () => void,
  ): Promise<boolean> {
    if (this.document.committing) await this.waitForCueCommit();
    this.check(operation);
    const session = this.media.status.session;
    const token = this.token;
    let doc = this.document.snapshot;
    const check = () => {
      this.check(operation, session);
      if (token !== this.token || this.document.snapshot !== doc)
        throw new Error(interfaceText().t('project:destinationsChanged'));
    };
    if (!this.path && !this.media.status.loaded && !doc.loaded) return false;
    const path =
      as || !this.path
        ? await this.client.chooseFile(
            'saveProject',
            this.path ??
              (this.media.status.loaded
                ? this.workspace.read().mediaPath
                : (doc.path ?? 'subtitles')
              ).replace(/\.[^/.\\]+$/, '') + '.vsfproject',
          )
        : this.path;
    check();
    if (!path) return false;
    if (!hasProjectExtension(path))
      throw new Error(interfaceText().t('project:extension'));

    const write =
      saveSubtitles &&
      doc.loaded &&
      (doc.dirty || this.document.dirty || doc.requiresSaveAs);
    if (write && (await this.needsEncodingReview())) return false;
    const plan = write ? await this.document.prepareSave(false) : null;
    if (write && !plan) return false;
    if (plan) doc = plan.document; // Applying the draft may advance the revision.
    check();
    const subtitle = plan?.destination ?? doc.path;
    if (subtitle && (path === subtitle || (plan && subtitle === this.path)))
      throw new Error(interfaceText().t('project:collision'));
    const copy = as && path !== this.path;
    const reference =
      token !== null && (plan || (copy && subtitle))
        ? await this.client.projectSubtitleReference(token, subtitle, null)
        : null;
    check();
    const updateSubtitleReference = !!reference?.changed;
    const confirm =
      (copy && subtitle) ||
      (plan && (updateSubtitleReference || doc.requiresSaveAs || !this.path));
    if (confirm) {
      const answer = await this.workspace.confirmReference({
        project: path,
        from: reference?.from ?? null,
        to: subtitle,
        // Even during quit, skipping the project is safe only after any
        // pending subtitle write has succeeded.
        action: 'save',
        canKeep: true,
        writesSubtitles: !!plan,
        copy,
        sharesSubtitle: copy && !!reference && !reference.changed,
      });
      check();
      if (answer !== 'keep') return false;
    }
    let savedSubtitles: string | undefined;
    if (plan) {
      // The native picker and confirmation both yield. Verify Rust still owns
      // this attachment before sending the version-checked subtitle write.
      if (confirm && token !== null) {
        const current = await this.client.projectSubtitleReference(
          token,
          subtitle,
          null,
        );
        if (
          current.changed !== reference?.changed ||
          current.from !== reference.from
        )
          throw new Error(interfaceText().t('project:referenceChanged'));
        check();
      }
      if (!(await plan.publish())) return false;
      doc = this.document.snapshot;
      check();
      savedSubtitles = doc.path ?? undefined;
    }
    const partial = () => {
      if (savedSubtitles)
        this.workspace.notify(
          interfaceText().t('project:onlySaved', { path: savedSubtitles }),
        );
      return false;
    };
    // A discarded edit may have changed cue order. Never bind its draft to older bytes.
    if (
      purpose === 'discard' &&
      doc.dirty &&
      stlLive.project(this.document, doc)
    )
      return true;
    const stl = stlLive.project(this.document, doc);
    const request: SaveProjectRequest = {
      ...(stl ? { stl } : {}),
      ...this.workspaceInput(session),
      path,
      token,
      updateSubtitleReference,
    };
    while (true) {
      check();
      let outcome;
      try {
        outcome = await this.client.saveProject(
          request,
          savedSubtitles ? 'afterSubtitleSave' : 'save',
        );
      } catch (error) {
        check();
        if (!savedSubtitles) throw error;
        const choice = await this.workspace.saveFailed({
          error: errorMessage(error),
          savedSubtitles,
          project: path,
        });
        if (choice !== 'retry') return partial();
        continue;
      }
      check();
      if (outcome.kind === 'saved') {
        stlLive.published(this.document, doc, stl);
        this.savedStudio = !!stl;
        this.savedSubtitle = request.subtitlePath;
        this.savedRelease = this.release;
        this.attachment = outcome.attachment;
        break;
      }
      if (purpose === 'discard') return true;
      const answer = await this.workspace.confirmReference({
        project: path,
        action: purpose,
        canKeep: true,
        ...(savedSubtitles ? { savedSubtitles } : {}),
        ...(outcome.kind === 'markerMediaChanged'
          ? { from: null, to: null, omitMarkers: true }
          : { from: outcome.from, to: outcome.to }),
      });
      check();
      if (purpose === 'quit' && answer === 'quit') {
        onQuitWithoutSaving?.();
        return true;
      }
      if (answer !== 'keep') return partial();
      if (outcome.kind === 'markerMediaChanged')
        request.omitMarkersFor = outcome.identity;
      else request.updateSubtitleReference = true;
    }
    const notice = savedSubtitles
      ? interfaceText().t('project:bothSaved')
      : interfaceText().t('project:projectSaved');
    let markers;
    try {
      markers = await this.workspace.refreshMarkers?.();
      this.check(operation, session);
      if (!(await this.document.command({ kind: 'status' }))) return false;
    } catch (error) {
      this.check(operation, session);
      this.workspace.notify(
        interfaceText().t(
          savedSubtitles
            ? 'project:bothRefreshFailed'
            : 'project:projectRefreshFailed',
          { detail: errorMessage(error) },
        ),
      );
      return false;
    }
    this.check(operation, session);
    if (request.omitMarkersFor && markers?.dirty !== false) {
      this.workspace.notify(interfaceText().t('project:markersUnsaved'));
      return false; // Keep the workspace open after a partial save.
    }
    this.workspace.notify(notice);
    return true;
  }
  async quit() {
    const operation = ++this.operation;
    if (this.document.committing) await this.waitForCueCommit();
    this.check(operation);
    const markers = await this.workspace.refreshMarkers?.();
    // A clean quit persists the opted-in recipe with the playhead and layout.
    // Other unsaved work gets one joint Save/Discard/Cancel decision.
    const contextWasDirty = this.needsProject(markers?.dirty, false);
    let saved = false;
    const promptedDocument = this.document.snapshot;
    let discardVersion: DocumentSnapshot | null = null;
    const confirmDiscard = () => {
      discardVersion = this.document.snapshot;
    };
    const proceed = await this.workspace.protect(
      async () => {
        saved = await this.saveWorkspaceAt(
          operation,
          contextWasDirty,
          confirmDiscard,
        );
        return saved;
      },
      () => {
        discardVersion = promptedDocument;
      },
      markers?.dirty,
      'quit',
    );
    this.check(operation);
    if (!proceed) return;
    // Context Save already wrote the project; Discard must leave its previous
    // reference relationship intact rather than autosaving the discarded choice.
    if (
      !saved &&
      !contextWasDirty &&
      this.token !== this.unconfirmedSaveToken &&
      this.path &&
      (this.media.status.loaded || this.document.snapshot.loaded)
    ) {
      let saveAs = false;
      while (true) {
        this.check(operation);
        try {
          if (
            !(await this.saveAt(
              operation,
              saveAs,
              false,
              discardVersion ? 'discard' : 'quit',
              confirmDiscard,
            ))
          )
            return;
          break;
        } catch (error) {
          this.check(operation);
          const choice = await this.workspace.saveFailed({
            error: errorMessage(error),
          });
          this.check(operation);
          if (choice === 'cancel') return;
          if (choice === 'quit') {
            confirmDiscard();
            break;
          }
          if (choice === 'saveAs') saveAs = true;
        }
      }
    }
    this.check(operation);
    await this.client.finishExit(
      discardVersion ?? this.document.snapshot,
      discardVersion !== null,
    );
  }
  dispose() {
    this.alive = false;
    ++this.operation;
  }
}
