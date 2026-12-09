const files = Object.keys(
  import.meta.glob(['../pages/**/*.astro', '../content/docs/**/*.{md,mdx}']),
);
const paths = new Set(
  files.map((file) =>
    file
      .replace(/^\.\.\/(?:pages|content\/docs)\//, '')
      .replace(/\.(?:astro|mdx?)$/, '')
      .replace(/(?:^|\/)index$/, ''),
  ),
);

export function hasPage(path: string) {
  return paths.has(path.replace(/^\/+|\/+$/g, ''));
}
