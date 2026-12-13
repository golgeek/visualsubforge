import type {
  CreateProjectOutcome,
  DocumentSnapshot,
  SaveProjectRequest,
} from '../client';

export interface ProjectNames {
  projectName: string;
  folder: string;
  companionName: string | null;
}

export type CreateChoice = 'created' | 'standalone' | 'cancel';

export interface CreateProjectPrompt extends ProjectNames {
  allowStandalone: boolean;
  reference: string | null;
  writesSubtitles: boolean;
  suffix: string;
  submit: (
    names: ProjectNames,
    omitMarkersFor?: SaveProjectRequest['omitMarkersFor'],
  ) => Promise<CreateProjectOutcome>;
}

export function projectDefaults(doc: DocumentSnapshot, mediaPath: string) {
  const source =
    doc.path && !doc.requiresSaveAs
      ? doc.path
      : (doc.suggestedSavePath ?? doc.path ?? mediaPath);
  const split = Math.max(source.lastIndexOf('/'), source.lastIndexOf('\\')) + 1;
  const folder = source.slice(0, split);
  const stem = source.slice(split).replace(/\.[^.]+$/, '') || 'Untitled';
  const language = /\.[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.exec(stem)?.[0] ?? '';
  const projectName = stem.slice(0, stem.length - language.length) || stem;
  // Recovery and resync may keep the protected source path. Never propose
  // creating the companion over that source, even before Rust's no-clobber check.
  const copy = doc.requiresSaveAs && doc.path === source ? '.copy' : '';
  const suffix = copy + language + '.' + (doc.format?.name ?? 'srt');
  const needsCompanion = doc.loaded && (!doc.path || doc.requiresSaveAs);
  return {
    projectName,
    folder,
    suffix,
    companionName: needsCompanion ? projectName + suffix : null,
    reference: needsCompanion ? null : doc.path,
  };
}
