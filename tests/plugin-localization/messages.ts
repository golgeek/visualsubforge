// Design prototype. Only reviewed data crosses this boundary. A separate
// closure belongs to each captured package, even for identical manifest IDs.
type Args = Readonly<Record<string, string | number>>;
const limits = { action: 256, column: 128, status: 1024, finding: 1024 };
const reserved = new Set([
  'OnSplitSubtitle',
  'OnRangeStartDblClick',
  'OnRangeStopDblClick',
  'OnSubtitleModification',
]);
const unsafeText = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u;
const encoder = new TextEncoder();
const bytes = (s: string) => encoder.encode(s).length;

// Invalid translations never affect script execution or the raw report.
export function messages(
  files: Readonly<Record<string, unknown>>,
  language: string | null,
) {
  const catalogs = new Map<string, Map<string, string>>();
  let size = 0;
  for (const [locale, raw] of Object.entries(files)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entries = new Map<string, string>();
    for (const [key, value] of Object.entries(raw)) {
      if (
        typeof value !== 'string' ||
        value.length > 1024 ||
        !value.trim() ||
        unsafeText.test(value) ||
        !/^(?:action|column|status|finding)\.[A-Za-z_$][\w$]{0,127}(?:\.(?:zero|one|two|few|many|other))?$/.test(
          key,
        )
      )
        continue;
      size += bytes(key) + bytes(value);
      if (size > 65536) throw new RangeError('Catalog budget exceeded');
      entries.set(key, value);
    }
    catalogs.set(locale, entries);
  }
  const chain = new Set<string>();
  if (language) {
    try {
      const tag = new Intl.Locale(language);
      chain.add(tag.baseName);
      const script = tag.script ?? tag.maximize().script;
      if (script) chain.add(tag.language + '-' + script);
      chain.add(tag.language);
    } catch {
      // Malformed preferences have no catalog. Preserve original display text.
    }
  }
  return (
    kind: keyof typeof limits,
    id: string,
    original: string,
    args: Args = {},
  ) => {
    if (
      !original ||
      !/^[A-Za-z_$][\w$]{0,127}$/.test(id) ||
      (kind === 'action' && reserved.has(id))
    )
      return original;
    if (
      Object.keys(args).length > 16 ||
      Object.values(args).some((value) =>
        typeof value === 'string'
          ? value.length > limits[kind]
          : !Number.isFinite(value),
      )
    )
      return original;
    const count = args.count;
    if (
      count !== undefined &&
      (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
    )
      return original;
    for (const locale of chain) {
      const entries = catalogs.get(locale);
      if (!entries) continue;
      const key = kind + '.' + id;
      const template =
        count === undefined
          ? entries.get(key)
          : (entries.get(
              key + '.' + new Intl.PluralRules(locale).select(count),
            ) ?? entries.get(key + '.other'));
      if (!template) continue;
      const used = new Set<string>();
      const placeholder = /{{([a-zA-Z][a-zA-Z0-9_]*)}}/g;
      if (/[{}]/.test(template.replace(placeholder, ''))) continue;
      const label = template.replace(placeholder, (_, name: string) => {
        used.add(name);
        return Object.hasOwn(args, name) ? String(args[name]) : '';
      });
      if (
        used.size === Object.keys(args).length &&
        [...used].every((name) => Object.hasOwn(args, name)) &&
        label.trim() &&
        !unsafeText.test(label) &&
        bytes(label) <= limits[kind]
      )
        return label;
    }
    return original;
  };
}
