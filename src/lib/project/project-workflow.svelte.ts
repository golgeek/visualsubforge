import { projectDefaults, type CreateProjectPrompt } from './create-project';
import {
  chooseFile,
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
import type { DocumentSession } from '../document/document-session.svelte';
import type {
  MediaSession,
  MarkerDiscard,
} from '../media/media-session.svelte';
import type { ProjectExitChoice } from './ProjectSaveFailureDialog.svelte';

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
  protect(
    saveContext: () => Promise<boolean>,
    onDiscard?: () => void,
    markers?: boolean,
    mediaOnly?: boolean,
  ): Promise<boolean>;
  confirmReference(prompt: ReferencePrompt): Promise<ReferenceChoice>;
  referenceIssue?(
    issue: ProjectReferenceIssue,
  ): Promise<'cancel' | 'choose' | 'reload' | 'skip'>;
  saveSubtitles(): Promise<boolean>;
  createProject(prompt: CreateProjectPrompt): Promise<boolean>;
  saveFailed(error: unknown): Promise<ProjectExitChoice>;
  notify(message: string): void;
}

// Rust owns the attachment token/baseline. This projection is adopted only after
// a complete restore/save. A failed open cannot autosave the old project path.
export class ProjectWorkflow {
  private attachment = $state.raw<ProjectAttachment | null>(null);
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
      throw new Error('Project operation cancelled');
    if (session !== undefined && this.media.status.session !== session)
      throw new Error('Media changed during project operation');
  }
  private async waitForCueCommit() {
    const operation = this.operation;
    const session = this.media.status.session;
    if (!(await this.document.waitForCommit()))
      throw new Error(
        'The cue edit could not settle. Try the project operation again.',
      );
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
      !this.document.snapshot.projectRulesDirty
    )
      return { discard: null };
    let discard: MarkerDiscard | null = null;
    const proceed = await this.workspace.protect(
      saveProjectToReplace ?? (() => this.save(false)),
      () => {
        if (markers?.dirty) discard = { session, revision: markers.revision };
      },
      markers?.dirty,
      !saveProjectToReplace,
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
          if (!this.workspace.referenceIssue) throw new Error(issue.message);
          const answer = await this.workspace.referenceIssue({
            path: issue.path,
            message: issue.message,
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
            throw new Error(
              'This project includes media and requires a build with native playback enabled',
            );
          return project;
        }
        if (!this.workspace.referenceIssue) throw new Error(issue.message);
        const choice = await this.workspace.referenceIssue(issue);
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
          !(await this.document.command({
            kind: 'open',
            path: project.subtitlePath,
            discard: true,
          }))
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
      this.attachment = attached;
      completed = true;
      this.workspace.notify(
        !project.mediaPath
          ? 'Subtitle project restored'
          : project.scenes?.mode === 'keyframes'
            ? 'Project restored · playback paused · keyframe markers skipped; run a visual scan'
            : 'Project restored · playback paused',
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
    if (!this.path) throw new Error('Save a project before saving its layout.');
    return this.saveAt(++this.operation, false, false);
  }
  async save(as: boolean) {
    const operation = ++this.operation;
    if (!this.path) return this.createAt(operation);
    return this.saveAt(operation, as, true);
  }
  private workspaceInput(session: number) {
    const current = this.workspace.read();
    return {
      mediaPath: this.media.status.loaded ? current.mediaPath : null,
      subtitlePath: this.document.snapshot.path,
      session,
      positionSeconds: this.media.projectPosition ?? 0,
      options: current.options,
    };
  }
  private async createAt(operation: number) {
    const opening = this.document.snapshot;
    const session = this.media.status.session;
    if (!this.media.status.loaded && !opening.loaded) return false;
    let partial: { path: string; revision: number } | null = null;
    let omitted = false;
    const created = await this.workspace.createProject({
      ...projectDefaults(opening, this.workspace.read().mediaPath),
      submit: async (names, omitMarkersFor) => {
        this.check(operation, session);
        if (opening.generation !== this.document.snapshot.generation)
          throw new Error(
            'The subtitle document changed; reopen Create Project.',
          );
        if (!partial && !(await this.document.apply()))
          throw new Error(
            this.document.editError || 'The cue draft could not be applied',
          );
        this.check(operation, session);
        const version = this.document.snapshot;
        if (
          version.generation !== opening.generation ||
          (partial && version.revision !== partial.revision)
        )
          throw new Error(
            'The subtitle document changed; reopen Create Project.',
          );
        const outcome = await this.client.createProject({
          ...names,
          generation: opening.generation,
          revision: version.revision,
          workspace: {
            ...this.workspaceInput(session),
            omitMarkersFor: omitMarkersFor ?? null,
            subtitlePath: partial?.path ?? opening.path,
          },
        });
        this.check(operation, session);
        if (outcome.kind === 'markerMediaChanged') return outcome;
        omitted = !!omitMarkersFor && outcome.kind === 'created';
        if (outcome.kind !== 'nothingWritten') {
          if (outcome.kind === 'created') this.attachment = outcome.attachment;
          else
            partial = {
              path: outcome.subtitlePath,
              revision: version.revision,
            };
          try {
            await this.document.command({ kind: 'status' });
            const markers = await this.workspace.refreshMarkers?.();
            if (markers && !markers.dirty) omitted = false;
          } catch (error) {
            this.check(operation, session);
            // Publication is known even if the follow-up status read fails.
            if (outcome.kind === 'subtitleSavedProjectFailed')
              return {
                ...outcome,
                error: outcome.error + ' · ' + String(error),
              };
            this.workspace.notify('Project created · ' + String(error));
            return outcome;
          }
          this.check(operation, session);
          if (outcome.kind === 'created')
            this.workspace.notify(
              omitted
                ? 'Project created without scene changes. The current scene changes remain unsaved.'
                : 'Project created',
            );
        }
        return outcome;
      },
    });
    return created && !omitted;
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
    const doc = this.document.snapshot;
    if (!this.path && !this.media.status.loaded && !doc.loaded) return false;
    if (
      saveSubtitles &&
      doc.loaded &&
      (doc.dirty || this.document.dirty || doc.requiresSaveAs)
    ) {
      const saved = await this.workspace.saveSubtitles();
      this.check(operation, session);
      if (!saved) return false;
    }
    const path =
      as || !this.path
        ? await this.client.chooseFile(
            'saveProject',
            this.path ??
              (this.media.status.loaded
                ? this.workspace.read().mediaPath
                : (this.document.snapshot.path ?? 'subtitles')
              ).replace(/\.[^/.\\]+$/, '') + '.vsfproject',
          )
        : this.path;
    this.check(operation, session);
    if (!path) return false;
    const request: SaveProjectRequest = {
      ...this.workspaceInput(session),
      path,
      token: this.token,
    };
    let outcome = await this.client.saveProject(request);
    this.check(operation, session);
    while (outcome.kind !== 'saved') {
      if (purpose === 'discard') return true;
      const answer = await this.workspace.confirmReference({
        project: path,
        action: purpose,
        canKeep: true,
        ...(outcome.kind === 'markerMediaChanged'
          ? { from: null, to: null, omitMarkers: true }
          : { from: outcome.from, to: outcome.to }),
      });
      this.check(operation, session);
      if (purpose === 'quit' && answer === 'quit') {
        onQuitWithoutSaving?.();
        return true;
      }
      if (answer !== 'keep') return false;
      if (outcome.kind === 'markerMediaChanged')
        request.omitMarkersFor = outcome.identity;
      else request.updateSubtitleReference = true;
      outcome = await this.client.saveProject(request);
      this.check(operation, session);
    }
    this.attachment = outcome.attachment;
    const markers = await this.workspace.refreshMarkers?.();
    if (!(await this.document.command({ kind: 'status' }))) return false;
    this.check(operation, session);
    if (request.omitMarkersFor && markers?.dirty !== false) {
      this.workspace.notify(
        'Other project changes saved. Your marker edits remain unsaved.',
      );
      return false; // Keep the workspace open after a partial save.
    }
    this.workspace.notify('Project saved');
    return true;
  }
  async quit() {
    const operation = ++this.operation;
    if (this.document.committing) await this.waitForCueCommit();
    this.check(operation);
    const markers = await this.workspace.refreshMarkers?.();
    const contextWasDirty =
      markers?.dirty ||
      this.document.snapshot.projectRulesDirty ||
      this.document.snapshot.translation?.dirty === true ||
      this.document.snapshot.review?.dirty === true;
    const promptedDocument = this.document.snapshot;
    let discardVersion: DocumentSnapshot | null = null;
    const confirmDiscard = () => {
      discardVersion = this.document.snapshot;
    };
    const proceed = await this.workspace.protect(
      () => this.saveAt(operation, false, true, 'quit', confirmDiscard),
      () => {
        discardVersion = promptedDocument;
      },
      markers?.dirty,
    );
    this.check(operation);
    if (!proceed) return;
    // Context Save already wrote the project; Discard must leave its previous
    // reference relationship intact rather than autosaving the discarded choice.
    if (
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
          const choice = await this.workspace.saveFailed(error);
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
