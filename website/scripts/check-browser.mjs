import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { chromium, webkit } from 'playwright';
import { address } from '../location.mjs';

const dist = new URL('../dist/', import.meta.url);
const evidence = new URL('../validation/', import.meta.url);
const imageLimit = 600_000;
const types = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.mjs': 'text/javascript',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
};
const images = /\.(?:avif|gif|ico|jpe?g|png|svg|webp)$/i;
const matrix = [
  { width: 1440, height: 900 },
  { width: 1024, height: 900 },
  { width: 390, height: 844 },
];
const themes = ['light', 'dark'];
const errors = [];
const imageRows = [];
const accessibilityRows = [];
const htmlFiles = (await readdir(dist, { recursive: true }))
  .filter((file) => file.endsWith('.html'))
  .sort();

function routeFor(file) {
  return address.pathname + file.replace(/(^|\/)index\.html$/, '$1');
}

function diskPath(requestUrl) {
  const url = new URL(requestUrl, 'http://localhost');
  if (!url.pathname.startsWith(address.pathname)) return undefined;
  const relative = decodeURIComponent(
    url.pathname.slice(address.pathname.length),
  );
  const file = new URL(
    relative.endsWith('/') || !relative ? relative + 'index.html' : relative,
    dist,
  );
  return file.href.startsWith(dist.href) ? file : undefined;
}

const server = createServer(async (request, response) => {
  try {
    const file = diskPath(request.url);
    if (!file) throw new Error('Outside the website');
    const { size } = await stat(file);
    response.writeHead(200, {
      'Content-Length': size,
      'Content-Type':
        types[extname(file.pathname)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    createReadStream(file).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

function inspectRequests(page, context) {
  const requested = new Set();
  const failed = new Set();
  const outside = new Set();
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin !== origin) outside.add(url.href);
    else if (request.resourceType() === 'image' || images.test(url.pathname))
      requested.add(url.pathname);
  });
  page.on('response', (response) => {
    if (response.status() >= 400)
      failed.add(`${response.status()} ${response.url()}`);
  });
  const routeCheck = context.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  return { requested, failed, outside, routeCheck };
}

async function scrollImages(page) {
  await page.locator('img').evaluateAll(async (elements) => {
    for (const image of elements) {
      if (!image.getClientRects().length) continue;
      image.scrollIntoView({ block: 'center', behavior: 'instant' });
      // WebKit can reject decode() before the lazy image has a current
      // request. Keep the image on screen until it has loaded and decoded.
      const source = () => image.currentSrc || image.src;
      let timeout;
      try {
        await Promise.race([
          (async () => {
            if (!image.complete)
              await new Promise((resolve, reject) => {
                image.addEventListener('load', resolve, { once: true });
                image.addEventListener(
                  'error',
                  () => reject(new Error('Failed to load ' + source())),
                  { once: true },
                );
              });
            await image.decode();
          })(),
          new Promise((_, reject) => {
            timeout = setTimeout(
              () => reject(new Error('Image did not decode: ' + source())),
              3000,
            );
          }),
        ]);
      } finally {
        clearTimeout(timeout);
      }
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
  await page.waitForLoadState('networkidle');
}

async function sumImages(paths) {
  const files = await Promise.all(
    [...paths].map(async (pathname) => {
      const { size } = await stat(diskPath(pathname));
      return { pathname, size };
    }),
  );
  return { files, bytes: files.reduce((sum, asset) => sum + asset.size, 0) };
}

// Runs in the page. Returns layout defects that screenshots alone would hide.
function layoutProblems() {
  const problems = [];
  for (const figure of document.querySelectorAll('figure.preview')) {
    const images = [...figure.querySelectorAll('img')].filter(
      (image) => image.getClientRects().length,
    );
    const image = images[0];
    if (images.length !== 1 || !image.naturalWidth || !image.alt.trim()) {
      problems.push('Expected one visible, decoded preview with alt text');
      continue;
    }
    if (image.parentElement.clientHeight !== image.clientHeight)
      problems.push('Unexpected spacing around preview: ' + image.currentSrc);
    const ratio = image.naturalWidth / image.naturalHeight;
    if (Math.abs(image.clientWidth / ratio - image.clientHeight) > 2)
      problems.push('Distorted preview: ' + image.currentSrc);
  }
  for (const pre of document.querySelectorAll('.sums pre')) {
    if (pre.scrollWidth > pre.clientWidth + 1)
      problems.push(
        `SHA256SUMS overflows horizontally (${pre.scrollWidth} > ${pre.clientWidth} px)`,
      );
  }
  for (const keys of document.querySelectorAll('.keys')) {
    const tops = [...keys.querySelectorAll('kbd')].map((key) =>
      Math.round(key.getBoundingClientRect().top),
    );
    if (new Set(tops).size > 1)
      problems.push(
        `keys of "${keys.getAttribute('aria-label')}" sit at different heights (${tops.join(', ')})`,
      );
  }
  for (const list of document.querySelectorAll('ol.round, .feature-outputs')) {
    const cards = [...list.children].map((card) =>
      card.getBoundingClientRect(),
    );
    for (const [index, card] of cards.entries()) {
      const row = cards.filter(
        (other) => Math.abs(other.top - card.top) < card.height / 2,
      );
      if (row.some((other) => Math.abs(other.top - card.top) > 1)) {
        problems.push(
          `cards in ${list.className} are staggered (card ${index + 1})`,
        );
        break;
      }
    }
  }
  for (const paragraph of document.querySelectorAll(
    '.sl-markdown-content > p',
  )) {
    const previous = paragraph.previousElementSibling;
    if (
      previous &&
      paragraph.getBoundingClientRect().top -
        previous.getBoundingClientRect().bottom <
        8
    )
      problems.push(
        `no space before paragraph "${paragraph.textContent.trim().slice(0, 40)}"`,
      );
  }
  return problems;
}

async function validatePage(
  browser,
  engine,
  file,
  viewport,
  colorScheme,
  override,
) {
  const theme = override ?? colorScheme;
  const path = routeFor(file);
  const label = `${engine} ${path} ${viewport.width}px ${theme}${override ? ' (saved override)' : ''}`;
  const context = await browser.newContext({
    viewport,
    colorScheme,
    deviceScaleFactor: 2,
  });
  try {
    await context.addInitScript((saved) => {
      if (saved) localStorage.setItem('starlight-theme', saved);
      window.websitePolicyViolations = [];
      document.addEventListener('securitypolicyviolation', (event) => {
        window.websitePolicyViolations.push(
          `${event.violatedDirective}: ${event.blockedURI}`,
        );
      });
    }, override);
    const page = await context.newPage();
    const { requested, failed, outside, routeCheck } = inspectRequests(
      page,
      context,
    );
    await routeCheck;
    const navigation = await page.goto(origin + path, {
      waitUntil: 'networkidle',
    });
    assert.equal(navigation?.status(), 200);
    await page.waitForFunction(
      (target) => document.documentElement.dataset.theme === target,
      theme,
    );
    const firstView = new Set(requested);
    await scrollImages(page);
    const opposite = theme === 'dark' ? 'light' : 'dark';
    const hiddenSources = await page
      .locator(`img.only-${opposite}`)
      .evaluateAll((elements) =>
        elements
          .flatMap((image) => [
            image.getAttribute('src'),
            ...image.srcset
              .split(',')
              .map((candidate) => candidate.trim().split(/\s+/)[0]),
          ])
          .filter(Boolean)
          .map((src) => new URL(src, document.baseURI).pathname),
      );
    const hiddenLoads = [...requested].filter((pathname) =>
      hiddenSources.includes(pathname),
    );
    const { files, bytes } = await sumImages(requested);
    const firstBytes = (await sumImages(firstView)).bytes;
    imageRows.push({
      engine,
      route: path,
      width: viewport.width,
      height: viewport.height,
      theme,
      override: Boolean(override),
      firstBytes,
      bytes,
      hiddenLoads,
      files,
    });
    if (viewport.width === 1440 && bytes > imageLimit)
      errors.push(`${label}: ${bytes} image bytes (limit ${imageLimit})`);
    if (hiddenLoads.length)
      errors.push(`${label}: hidden theme loaded ${hiddenLoads.join(', ')}`);
    for (const problem of await page.evaluate(layoutProblems))
      errors.push(`${label}: ${problem}`);

    if (engine === 'Chromium' && !override) {
      const routeName =
        file
          .replace(/(^|\/)index\.html$/, '')
          .replace(/\.html$/, '')
          .replace(/\/$/, '')
          .replaceAll('/', '-') || 'home';
      await page.screenshot({
        fullPage: true,
        path: new URL(
          `screenshots/${routeName}-${viewport.width}-${theme}.png`,
          evidence,
        ).pathname,
      });
      if (viewport.width === 1440)
        await checkAccessibility(page, label, path, theme);
    }
    if (
      file === 'cli/resync/index.html' &&
      viewport.width === 1440 &&
      theme === 'light' &&
      !override
    ) {
      await checkSearch(page, engine);
    }
    if (
      file === 'cli/resync/index.html' &&
      viewport.width === 390 &&
      theme === 'light'
    ) {
      const trigger = page.getByRole('button', { name: 'Docs menu' });
      assert.equal(
        await trigger.getAttribute('aria-controls'),
        'starlight__sidebar',
      );
      await trigger.press('Enter');
      await page.locator('.docs-menu-trigger[aria-expanded="true"]').waitFor();
      await page.getByRole('navigation', { name: 'Documentation' }).waitFor();
      await page.keyboard.press('Escape');
      await page.locator('.docs-menu-trigger[aria-expanded="false"]').waitFor();
      console.log(`${engine}: Docs menu toggled with Enter and Escape.`);
    }
    if (outside.size)
      errors.push(`${label}: third-party requests ${[...outside].join(', ')}`);
    if (failed.size)
      errors.push(`${label}: failed requests ${[...failed].join(', ')}`);
    const violations = await page.evaluate(() => [
      ...new Set(window.websitePolicyViolations),
    ]);
    if (violations.length)
      errors.push(`${label}: CSP violations ${violations.join(', ')}`);
    console.log(
      `${label}: ${bytes} B / ${firstBytes} B initially / ${hiddenLoads.length} other-theme loads`,
    );
  } catch (error) {
    errors.push(`${label}: ${error.message}`);
  } finally {
    await context.close();
  }
}

async function checkSearch(page, engine) {
  const search = page.locator('site-search');
  await search.locator('button[data-open-modal]:visible').first().click();
  const dialog = page.getByRole('dialog');
  const searchInput = dialog
    .locator('input[type="text"], input[type="search"]')
    .first();
  await searchInput.fill('resync');
  await dialog
    .locator('a[href*="/cli/resync/"]')
    .first()
    .waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  console.log(
    `${engine}: Pagefind returned the resync reference and closed with Escape.`,
  );
}

async function checkAccessibility(page, label, route, theme) {
  const { passes, violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const applicable = passes.length + violations.length;
  const score = applicable ? Math.round((100 * passes.length) / applicable) : 0;
  accessibilityRows.push({
    route,
    theme,
    score,
    passes: passes.length,
    violations,
  });
  console.log(
    `${label}: axe ${score}% (${passes.length} passing, ${violations.length} violated rules)`,
  );
  for (const violation of violations) {
    errors.push(
      `${label}: axe ${violation.id} (${violation.nodes.map((node) => node.target.join(' ')).join(', ')})`,
    );
  }
}

async function checkInteractive(browser) {
  const context = await browser.newContext({ colorScheme: 'dark' });
  try {
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'platform', { value: 'Win32' });
      Object.defineProperty(navigator, 'userAgentData', {
        value: { platform: 'Windows' },
      });
    });
    const page = await context.newPage();
    await page.goto(origin + address.pathname + 'download/', {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector('.os-primary[data-platform="windows"]');
    const beta = page.locator('#beta');
    if (await beta.count()) {
      assert.equal(await beta.evaluate((el) => el.open), false);
      const primary = page.locator('.os-primary .asset').first();
      const before = await primary.textContent();
      assert.doesNotMatch(before, /-beta\./);
      await beta.locator('summary').focus();
      await page.keyboard.press('Enter');
      await beta.locator('pre').waitFor();
      assert.match(await beta.locator('pre').textContent(), /-beta\./);
      assert.equal(await primary.textContent(), before);
      assert.equal(
        await beta.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        true,
      );
      await beta.locator('summary').click();
      await page.goto(origin + address.pathname + 'download/#beta');
      await beta.locator('pre').waitFor();
      await page.reload({ waitUntil: 'networkidle' });
      await beta.locator('pre').waitFor();
      assert.equal(await primary.textContent(), before);
    }
    const selected = page.getByRole('tab', { selected: true });
    await selected.waitFor();
    assert.equal(await selected.getAttribute('data-tab'), 'windows');
    await selected.focus();
    for (const [key, platform] of [
      ['ArrowRight', 'linux'],
      ['End', 'linux'],
      ['Home', 'mac'],
      ['ArrowLeft', 'linux'],
    ]) {
      await page.keyboard.press(key);
      assert.equal(await selected.getAttribute('data-tab'), platform);
      assert.equal(
        await page.getByRole('tabpanel').getAttribute('id'),
        `install-${platform}`,
      );
      assert.equal(
        await selected.evaluate((tab) => document.activeElement === tab),
        true,
      );
    }
    await page.goto(origin + address.pathname, { waitUntil: 'networkidle' });
    const toggle = page.locator('[data-theme-toggle]').first();
    await toggle.click();
    await page.waitForFunction(
      () => document.documentElement.dataset.theme === 'light',
    );
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(
      () => document.documentElement.dataset.theme === 'light',
    );
    console.log(
      'Interactions: OS card, keyboard tabs, persisted theme override passed.',
    );
  } catch (error) {
    errors.push(`Interactions: ${error.message}`);
  } finally {
    await context.close();
  }
}

await mkdir(new URL('screenshots/', evidence), { recursive: true });
try {
  for (const [type, engine, viewports] of [
    [chromium, 'Chromium', matrix],
    [webkit, 'WebKit', matrix.slice(0, 1)],
  ]) {
    const browser = await type.launch();
    try {
      for (const file of htmlFiles) {
        for (const viewport of viewports) {
          for (const theme of themes)
            await validatePage(browser, engine, file, viewport, theme);
        }
      }
      if (htmlFiles.includes('index.html'))
        await validatePage(
          browser,
          engine,
          'index.html',
          matrix[0],
          'light',
          'dark',
        );
      if (engine === 'Chromium' && htmlFiles.includes('download/index.html'))
        await checkInteractive(browser);
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
  await writeFile(
    new URL('image-loads.json', evidence),
    JSON.stringify(imageRows, null, 2) + '\n',
  );
  await writeFile(
    new URL('accessibility.json', evidence),
    JSON.stringify(accessibilityRows, null, 2) + '\n',
  );
  const report = [
    '# Website validation',
    '',
    'Image bytes are unique resources requested by a fresh browser context at 2× device scale.',
    'Axe scores count the proportion of applicable WCAG A/AA rules that passed.',
    '',
    '## Image delivery',
    '',
    '| Browser | Page | Viewport | Theme | Initial bytes | After scrolling | Other-theme loads |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...imageRows.map(
      (row) =>
        `| ${row.engine} | ${row.route} | ${row.width}×${row.height} | ${row.theme}${row.override ? ' (override)' : ''} | ${row.firstBytes} | ${row.bytes} | ${row.hiddenLoads.length} |`,
    ),
    '',
    '## Accessibility',
    '',
    '| Page | Theme | Axe score | Passed rules | Violated rules |',
    '| --- | --- | --- | --- | --- |',
    ...accessibilityRows.map(
      (row) =>
        `| ${row.route} | ${row.theme} | ${row.score}% | ${row.passes} | ${row.violations.length} |`,
    ),
    '',
    '## Findings',
    '',
    ...(errors.length
      ? errors.map((error) => `- ${error}`)
      : ['All browser checks passed.']),
    '',
  ];
  await writeFile(new URL('report.md', evidence), report.join('\n'));
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
}
