import ts from 'typescript';

// JSON.parse keeps only the last value. Read the original keys of the flat
// catalog too, including escaped spellings that decode to the same name.
export function checkKeys(path, source, error) {
  const object = ts.parseJsonText(path, source).statements[0]?.expression;
  if (!object || !ts.isObjectLiteralExpression(object)) return;
  const seen = new Set();
  for (const property of object.properties) {
    const key = property.name.text;
    if (seen.has(key))
      error(`${path}: duplicate key "${key}". Keep one entry.`);
    seen.add(key);
  }
}
