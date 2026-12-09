import { readdir, readFile, stat } from 'node:fs/promises';
import { posix } from 'node:path';
import { load } from 'cheerio';
import { address } from '../location.mjs';

const dist = new URL('../dist/', import.meta.url);
const mediaLimit = 15_000_000;
const errors = [];
const files = new Set(
  await readdir(dist, { recursive: true }).then(async (entries) =>
    (
      await Promise.all(
        entries.map(async (entry) =>
          (await stat(new URL(entry, dist))).isFile() ? entry : undefined,
        ),
      )
    ).filter(Boolean),
  ),
);
const documents = new Map();
let checkedLinks = 0;
let checkedResources = 0;

function routeFor(file) {
  return new URL(file.replace(/(^|\/)index\.html$/, '$1'), address);
}

function findFile(url) {
  const local = decodeURIComponent(url.pathname.slice(address.pathname.length));
  return [local, posix.join(local, 'index.html')].find((file) =>
    files.has(file),
  );
}

function checkUrl(value, from, resource = false) {
  const href = value?.trim();
  if (!href) return;
  if (resource) checkedResources++;
  else checkedLinks++;

  try {
    const url = new URL(href, from);
    if (url.origin !== address.origin || url.protocol !== address.protocol) {
      if (resource) errors.push(`${from.pathname}: external resource ${href}`);
      return;
    }
    if (!url.pathname.startsWith(address.pathname)) {
      errors.push(`${from.pathname}: link leaves the site base path ${href}`);
      return;
    }
    const file = findFile(url);
    if (!file) {
      errors.push(`${from.pathname}: missing destination ${href}`);
      return;
    }
    if (resource || !url.hash || !documents.has(file)) return;
    const fragment = decodeURIComponent(url.hash.slice(1));
    if (!documents.get(file).has(fragment))
      errors.push(`${from.pathname}: missing anchor ${href}`);
  } catch (error) {
    errors.push(`${from.pathname}: invalid URL ${href} (${error.message})`);
  }
}

function checkCss(css, from) {
  const imports = css.matchAll(/@import\s+["']([^"']+)["']/gi);
  for (const [, value] of imports) checkUrl(value, from, true);
  const urls = css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi);
  for (const [, doubleQuoted, singleQuoted, unquoted] of urls) {
    const value = doubleQuoted ?? singleQuoted ?? unquoted;
    if (!value.startsWith('#')) checkUrl(value, from, true);
  }
}

const pages = new Map();
for (const file of files) {
  if (!file.endsWith('.html')) continue;
  const $ = load(await readFile(new URL(file, dist), 'utf8'));
  pages.set(file, $);
  documents.set(
    file,
    new Set(
      $('[id], a[name]')
        .map((_, element) => $(element).attr('id') ?? $(element).attr('name'))
        .get(),
    ),
  );
}

const nonLoadingLinkRels = new Set([
  'alternate',
  'author',
  'canonical',
  'help',
  'license',
  'next',
  'prev',
  'search',
]);
for (const [file, $] of pages) {
  const from = routeFor(file);
  if (
    !(
      $('meta[http-equiv="Content-Security-Policy" i]').attr('content') ?? ''
    ).includes("default-src 'self'")
  ) {
    errors.push(
      `${from.pathname}: missing same-origin content security policy`,
    );
  }
  $('a[href], area[href]').each((_, element) =>
    checkUrl($(element).attr('href'), from),
  );
  $('link[href]').each((_, element) => {
    const rel = ($(element).attr('rel') ?? '').toLowerCase().split(/\s+/);
    const href = $(element).attr('href');
    // Starlight names its generated error page 404.html and assigns it the 404 slug.
    if (
      file === '404.html' &&
      rel.includes('canonical') &&
      href === new URL('404/', address).href
    )
      return;
    checkUrl(
      href,
      from,
      rel.some((token) => !nonLoadingLinkRels.has(token)),
    );
  });
  $(
    '[src], [poster], object[data], form[action], a[ping], svg use[href], svg use[xlink\\:href], svg image[href], svg image[xlink\\:href]',
  ).each((_, element) => {
    for (const key of [
      'src',
      'poster',
      'data',
      'action',
      'ping',
      'href',
      'xlink:href',
    ]) {
      const value = $(element).attr(key);
      if (key === 'ping' && value) {
        for (const endpoint of value.trim().split(/\s+/))
          checkUrl(endpoint, from, true);
      } else if (value && !value.startsWith('#')) {
        checkUrl(value, from, true);
      }
    }
  });
  $('[srcset], [imagesrcset]').each((_, element) => {
    const set = $(element).attr('srcset') ?? $(element).attr('imagesrcset');
    for (const candidate of set.split(','))
      checkUrl(candidate.trim().split(/\s+/)[0], from, true);
  });
  $(
    'meta[property^="og:image"], meta[property^="og:video"], meta[name="twitter:image"]',
  ).each((_, element) => {
    const property = $(element).attr('property') ?? $(element).attr('name');
    if (!/:(alt|width|height|type)$/.test(property))
      checkUrl($(element).attr('content'), from, true);
  });
  $('meta[http-equiv="refresh" i]').each((_, element) => {
    const target = $(element)
      .attr('content')
      ?.match(/;\s*url\s*=\s*(.+)/i)?.[1];
    if (target) checkUrl(target.replace(/^['"]|['"]$/g, ''), from, true);
  });
  $('style').each((_, element) => checkCss($(element).text(), from));
  $('[style]').each((_, element) => checkCss($(element).attr('style'), from));
  // A menu label ending in "…" must not be followed by a sentence period.
  const visible = $('body').clone();
  visible.find('script, style, [aria-hidden="true"]').remove();
  for (const [doubled] of visible
    .text()
    .replace(/\s+/g, ' ')
    .matchAll(/\S{0,30}…\s?\./g))
    errors.push(`${from.pathname}: doubled punctuation "${doubled}"`);
  if (/\b(?:PLACEHOLDER|SYNTHETIC STAND-IN)\b/.test($('body').text())) {
    errors.push(`${from.pathname}: prototype media marker in page copy`);
  }
}
for (const file of files) {
  if (file.endsWith('.css'))
    checkCss(
      await readFile(new URL(file, dist), 'utf8'),
      new URL(file, address),
    );
}

const mediaExtensions =
  /\.(?:aac|avif|flac|gif|ico|jpe?g|mkv|m4a|mp3|mp4|ogg|opus|png|svg|wav|webm|webp)$/i;
const media = [...files].filter(
  (file) => file.startsWith('media/') || mediaExtensions.test(file),
);
const mediaBytes = (
  await Promise.all(media.map((file) => stat(new URL(file, dist))))
).reduce((total, { size }) => total + size, 0);
if (mediaBytes > mediaLimit)
  errors.push(`Media directory uses ${mediaBytes} bytes (limit ${mediaLimit})`);

console.log(`Links: ${checkedLinks} references across ${pages.size} pages`);
console.log(`Same-origin references: ${checkedResources}`);
console.log(
  `Media: ${media.length} files, ${mediaBytes} bytes (limit ${mediaLimit})`,
);
if (errors.length > 0) {
  console.error([...new Set(errors)].join('\n'));
  process.exitCode = 1;
}
