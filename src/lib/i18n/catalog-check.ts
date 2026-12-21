type Messages = Record<string, string>;
const plural = /_(zero|one|two|few|many|other)$/;

function parameters(text: string) {
  const names = Array.from(text.matchAll(/{{(\w+)}}/g), (match) => match[1]);
  return [...new Set(names)].sort().join(',');
}

/** Compare applicable forms directly, without filling gaps from the runtime fallback. */
export function checkMessages(
  reference: Messages,
  translation: Record<string, unknown>,
  language: string,
) {
  const errors: string[] = [];
  const expected = new Map<string, string>();
  const forms = new Intl.PluralRules(language).resolvedOptions()
    .pluralCategories;
  for (const [key, source] of Object.entries(reference)) {
    const base = key.replace(plural, '');
    if (base === key) {
      expected.set(key, source);
    } else if (key === base + '_other') {
      for (const form of forms) expected.set(base + '_' + form, source);
    } else if (!Object.hasOwn(reference, base + '_other')) {
      errors.push(`${key} needs an English _other form`);
    }
  }
  const valid = new Set<string>();
  for (const [key, text] of Object.entries(translation)) {
    const source = expected.get(key);
    if (source === undefined) errors.push(`${key} is unknown for ${language}`);
    else if (typeof text !== 'string' || !text.trim()) {
      errors.push(`${key} must be a nonempty string`);
    } else if (/[{}]|\$t\(/.test(text.replace(/{{\w+}}/g, ''))) {
      errors.push(`${key} must use plain text and {{name}} placeholders`);
    } else if (parameters(text) !== parameters(source)) {
      errors.push(`${key} expected placeholders [${parameters(source)}]`);
    } else valid.add(key);
  }
  const missing: string[] = [];
  const messages = new Set<string>();
  const incomplete = new Set<string>();
  for (const key of expected.keys()) {
    const message = key.replace(plural, '');
    messages.add(message);
    if (!valid.has(key)) incomplete.add(message);
    if (!Object.hasOwn(translation, key)) missing.push(key);
  }
  if (language === 'en' && missing.length)
    errors.push(`missing ${missing.join(', ')}`);
  return {
    completeMessages: messages.size - incomplete.size,
    messageTotal: messages.size,
    validEntries: valid.size,
    total: expected.size,
    missing,
    errors,
  };
}
