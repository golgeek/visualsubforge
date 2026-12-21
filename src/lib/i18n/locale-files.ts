// Bundle translations offline, including partial languages added by contributors.
export const localeFiles = import.meta.glob<Record<string, string>>(
  './locales/*/*.json',
  { eager: true, import: 'default' },
);
