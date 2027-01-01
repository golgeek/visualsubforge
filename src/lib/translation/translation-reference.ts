import { interfaceText } from '../i18n/interface.svelte';
import { chooseFile, type TranslationLanguages } from '../client';
import type { Workspace } from '../workspace/workspace.svelte';
import type { DocumentSession } from '../document/document-session.svelte';
import type {
  MemoryOperation,
  TranslationSession,
} from './translation-session.svelte';
import type { UnsavedChanges } from '../document/unsaved-changes';
import type { WorkspacePreferences } from '../settings/workspace-preferences.svelte';
export class TranslationReference {
  private alive = true;
  constructor(
    private workspace: Workspace,
    private subtitles: DocumentSession,
    private translation: TranslationSession,
    private unsaved: UnsavedChanges,
    private preferences: WorkspacePreferences,
    private saveProject: () => Promise<boolean>,
  ) {}
  run = async (
    operation:
      | 'attach'
      | 'copy'
      | 'detach'
      | 'encoding'
      | { memory: MemoryOperation }
      | { offsetMs: number }
      | { languages: TranslationLanguages },
  ) => {
    if (!this.workspace.canAct) return false;
    let accepted = false;
    await this.workspace.task(async () => {
      if (this.subtitles.committing) {
        const before = this.subtitles.snapshot;
        if (!(await this.subtitles.waitForCommit())) return;
        const after = this.subtitles.snapshot;
        if (
          before.generation !== after.generation ||
          before.translation?.epoch !== after.translation?.epoch
        )
          throw new Error(interfaceText().t('translation:changed'));
      }
      if (!this.alive) return;
      if (operation === 'attach' || operation === 'copy') {
        const path = await chooseFile(
          'subtitles',
          this.subtitles.snapshot.translation?.reference?.path ??
            this.subtitles.snapshot.path,
        );
        if (!this.alive || !path) return;
        if (
          operation === 'copy' &&
          !(await this.unsaved.protect(this.saveProject))
        )
          return;
        if (!this.alive) return;
        accepted = await this.translation.load(path, operation === 'copy');
        if (accepted) {
          this.workspace.notice =
            operation === 'copy'
              ? interfaceText().t('translation:copied')
              : interfaceText().t('translation:attached');
          this.preferences.invalidateQuality();
        }
      } else if (operation === 'encoding') {
        accepted = await this.translation.load(null, false);
        if (accepted) this.preferences.invalidateQuality();
      } else if (operation === 'detach')
        accepted = await this.translation.detach();
      else if ('memory' in operation) {
        const before = this.subtitles.snapshot;
        const { memory } = operation;
        let path = null;
        if (memory !== 'detach') {
          path = await chooseFile(
            memory === 'create'
              ? 'createTranslationMemory'
              : 'translationMemory',
            before.translation?.memoryPath ?? before.path,
          );
          if (!this.alive || !path) return;
          if (before !== this.subtitles.snapshot)
            throw new Error(interfaceText().t('translation:targetChanged'));
        }
        accepted = await this.translation.memory(memory, path);
        if (accepted)
          this.workspace.notice = interfaceText().t(
            memory === 'detach'
              ? 'translation:memoryDetached'
              : 'translation:memoryAttached',
          );
      } else if ('languages' in operation)
        accepted = await this.translation.setLanguages(operation.languages);
      else accepted = await this.translation.setOffset(operation.offsetMs);
    });
    return accepted;
  };
  dispose() {
    this.alive = false;
  }
}
