type Version = { generation: number; revision: number };

/** Refreshing metadata at the same version can retain all editor fields. */
export function keepDraftOnAdoption(
  before: Version,
  next: Version,
  readOnly: boolean,
  options: { preserveDraft?: boolean; discardDraft?: boolean } = {},
) {
  return (
    (readOnly || !!options.preserveDraft) &&
    !options.discardDraft &&
    before.generation === next.generation &&
    before.revision === next.revision
  );
}
