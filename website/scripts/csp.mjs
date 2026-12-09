import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import { address } from '../location.mjs';

const hash = (value) =>
  `'sha256-${createHash('sha256').update(value.replace(/\r\n?/g, '\n')).digest('base64')}'`;

export function policyFor(html) {
  const $ = load(html);
  const scripts = new Set(
    $('script:not([src])')
      .map((_, element) => hash($(element).html() ?? ''))
      .get(),
  );
  // Pagefind's local search index is decoded by its own local WASM module.
  const wasm =
    $('script[src*="pagefind"], link[href*="pagefind"], site-search').length > 0
      ? " 'wasm-unsafe-eval'"
      : '';
  return [
    "default-src 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "form-action 'none'",
    `script-src 'self'${wasm}${scripts.size ? ' ' + [...scripts].join(' ') : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "connect-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    "media-src 'self'",
    "worker-src 'self'",
  ].join('; ');
}

// Starlight and Pagefind bundle SVG masks as data URLs. Extract them so all
// artwork obeys the same self-only policy as the screenshots.
async function localizeSvgUrls(css, root) {
  const icons = new Map();
  const rewritten = css.replace(
    /url\(\s*(?:"(data:image\/svg\+xml[^"]*)"|'(data:image\/svg\+xml[^']*)'|(data:image\/svg\+xml[^)]*))\s*\)/gi,
    (_, doubleQuoted, singleQuoted, bare) => {
      const data = doubleQuoted ?? singleQuoted ?? bare;
      const comma = data.indexOf(',');
      const payload = data.slice(comma + 1);
      const svg = data.slice(0, comma).endsWith(';base64')
        ? Buffer.from(payload, 'base64')
        : Buffer.from(decodeURIComponent(payload));
      const digest = createHash('sha256')
        .update(svg)
        .digest('hex')
        .slice(0, 20);
      const name = `icon-${digest}.svg`;
      icons.set(name, svg);
      return `url("${address.pathname}_icons/${name}")`;
    },
  );
  if (icons.size) {
    const directory = join(root, '_icons');
    await mkdir(directory, { recursive: true });
    await Promise.all(
      [...icons].map(([name, data]) => writeFile(join(directory, name), data)),
    );
  }
  return rewritten;
}

export function addContentSecurityPolicy() {
  return {
    name: 'vsf-content-security-policy',
    hooks: {
      'astro:build:done': async ({ dir }) => {
        const root = fileURLToPath(dir);
        for (const entry of await readdir(root, {
          recursive: true,
          withFileTypes: true,
        })) {
          if (!entry.isFile()) continue;
          const file = join(entry.parentPath, entry.name);
          if (entry.name.endsWith('.css')) {
            const css = await readFile(file, 'utf8');
            const localized = await localizeSvgUrls(css, root);
            if (localized !== css) await writeFile(file, localized);
            continue;
          }
          if (!entry.name.endsWith('.html')) continue;
          const html = await readFile(file, 'utf8');
          if (!/<head(?:\s[^>]*)?>/i.test(html))
            throw new Error(`Missing head in ${file}.`);
          const policy = policyFor(html);
          await writeFile(
            file,
            html.replace(
              /<head(?:\s[^>]*)?>/i,
              (head) =>
                `${head}<meta http-equiv="Content-Security-Policy" content="${policy}">`,
            ),
          );
        }
      },
    },
  };
}
