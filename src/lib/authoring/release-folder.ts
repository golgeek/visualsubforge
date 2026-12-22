// Device-local convenience only. The project never carries destination paths.
const key = 'vsf.release-folders.v1';
function entries(): [string, string][] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(value))
      return value
        .slice(0, 20)
        .filter(
          (entry): entry is [string, string] =>
            Array.isArray(entry) &&
            entry.length === 2 &&
            entry.every((s) => typeof s === 'string'),
        );
  } catch {
    /* Optional storage may be disabled. */
  }
  return [];
}
export function lastFolder(project?: string) {
  return project && entries().find(([path]) => path === project)?.[1];
}
export function rememberFolder(project: string, folder: string) {
  try {
    const next = [
      [project, folder],
      ...entries().filter(([path]) => path !== project),
    ];
    localStorage.setItem(key, JSON.stringify(next.slice(0, 20)));
  } catch {
    /* The files have already been written. */
  }
}
