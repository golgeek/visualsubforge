import test from 'node:test';
import { Linter } from 'eslint';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { messages } from '../../src/lib/authoring/plugin-messages.ts';

const examples = new URL('../../examples/plugins/', import.meta.url);
const source = (path) => readFileSync(new URL(path, examples), 'utf8');
function files(pkg) {
  const dir = 'localized-' + pkg + '/locales/';
  return Object.fromEntries(
    readdirSync(new URL(dir, examples)).map((file) => [
      file.slice(0, -5),
      JSON.parse(source(dir + file)),
    ]),
  );
}
const french = messages(files('general'), 'fr-CA');

test('unmodified VSS action, separate packages with the same ID and raw CLI output', () => {
  const labels = [];
  runInNewContext(source('vss-general/action_trim.js'), {
    VSSCore: {
      RegisterJavascriptAction: (id, caption) => labels.push([id, caption]),
    },
  });
  const [id, caption] = labels[0];
  const other = messages(
    { fr: { 'action.TrimLines': 'Deuxième module' } },
    'fr',
  );
  assert.equal(
    french('action', id, caption),
    'Supprimer les espaces en fin de ligne',
  );
  assert.equal(other('action', id, caption), 'Deuxième module');
  for (const locale of [null, 'en', 'it', 'invalid_tag'])
    assert.equal(
      messages(files('general'), locale)('action', id, caption),
      caption,
    );
  assert.equal(french('action', 'Another', caption), caption);
  assert.equal(
    french('status', 'unknown', 'Selected cues: 2'),
    'Selected cues: 2',
  );
});

test('the legacy fallback uses ES3 syntax including its action', () => {
  const diagnostics = new Linter().verify(
    source('localized-general/general_plugin.js'),
    {
      languageOptions: { ecmaVersion: 3, sourceType: 'script' },
      linterOptions: { reportUnusedDisableDirectives: 'off' },
    },
  );
  assert.deepEqual(diagnostics, []);
});

test('general script emits optional metadata without depending on it', () => {
  // Only repository fixtures. This models host callbacks, not a VSS runtime.
  for (const count of [0, 1, 2]) {
    const run = (extended) => {
      let status, details, column;
      const ctx = {
        VSSCore: {
          GetSelectedCount: () => count,
          LAST_CORE_COL_IDX: 5,
          RegisterJavascriptAction: (id, caption, key) => {
            assert.deepEqual(
              [id, caption, key],
              ['TrimLines', 'Trim selected lines', ''],
            );
          },
        },
        SetStatusBarText: (s) => {
          status = s;
        },
      };
      if (extended)
        ctx.VSF = {
          statusMessage: (id, args) => {
            details = [id, args];
          },
          columnId: (id) => {
            column = id;
          },
        };
      runInNewContext(source('localized-general/general_plugin.js'), ctx);
      ctx.VSSPlugin.OnSelectedSubtitle();
      for (let i = 0; i <= 5; i++) {
        assert.equal(ctx.VSSPlugin.GetColumnTitle(i), '');
        assert.equal(ctx.VSSPlugin.HasColumnCustomText(i), false);
        assert.equal(ctx.VSSPlugin.GetColumnText(i, null), '');
      }
      assert.equal(column, undefined);
      assert.equal(ctx.VSSPlugin.HasColumnCustomText(6), true);
      assert.equal(
        ctx.VSSPlugin.GetColumnText(6, { Start: 500, Stop: 1500 }),
        '1000',
      );
      const title = ctx.VSSPlugin.GetColumnTitle(6);
      return { status, title, details, column };
    };
    const legacy = run(false);
    const {
      status,
      title,
      details: [id, args],
      column,
    } = run(true);
    assert.equal(status, legacy.status);
    assert.equal(title, legacy.title);
    assert.equal(
      french('status', id, status, args),
      count +
        ' ' +
        (count === 2 ? 'sous-titres sélectionnés' : 'sous-titre sélectionné'),
    );
    assert.equal(french('column', column, title), 'Durée en millisecondes');
  }
});

test('finding translation cannot decide whether to run a fix', () => {
  const ctx = {};
  runInNewContext(source('localized-checker/main.js'), ctx);
  const frenchChecker = messages(files('checker'), 'fr');
  for (const text of ['Already clean', 'Trim me  ']) {
    const cue = { text, index: 2, id: '2' };
    function invoke(extended) {
      let details;
      const edits = [];
      const host = { update: (id, patch) => edits.push([id, patch.text]) };
      if (extended)
        host.findingMessage = (id, args) => {
          details = [id, args];
        };
      const raw = ctx.VSFPlugin.check(cue, host);
      if (raw) ctx.VSFPlugin.fix(cue, host);
      return {
        raw,
        edits,
        display: details
          ? frenchChecker('finding', details[0], raw, details[1])
          : raw,
      };
    }
    const a = invoke(false),
      b = invoke(true);
    assert.equal(a.raw, b.raw);
    assert.deepEqual(a.edits, b.edits);
    assert.equal(
      b.display,
      text.endsWith(' ') ? 'Espaces en fin de ligne dans le sous-titre 2' : '',
    );
  }
});

test('protect reserved hooks, limits, literal data and named parameters', () => {
  const t = messages(
    {
      fr: {
        'action.OnSplitSubtitle': 'spoof',
        'action.large': 'é'.repeat(129),
        'action.blank': '  ',
        'action.control': 'x\u202ey',
        'finding.bad': '{{other}}',
        'finding.good': 'Text {{cue}}',
      },
    },
    'fr',
  );
  for (const id of [
    'OnSplitSubtitle',
    'large',
    'blank',
    'control',
    'constructor',
  ])
    assert.equal(t('action', id, 'original'), 'original');
  assert.equal(t('finding', 'bad', 'fallback', { cue: 'x' }), 'fallback');
  assert.equal(
    t('finding', 'good', 'original', { cue: '{{other}}' }),
    'Text {{other}}',
  );
  assert.equal(t('finding', 'good', '', { cue: 'x' }), '');
});

test('one oversized catalog falls back without affecting another package', () => {
  const files = {
    fr: { 'action.TrimLines': 'Should not be retained' },
    it: Object.fromEntries(
      Array.from({ length: 65 }, (_, i) => ['finding.k' + i, 'é'.repeat(512)]),
    ),
  };
  const display = messages(files, 'fr');
  assert.equal(display('action', 'TrimLines', 'Original'), 'Original');
  assert.equal(
    french('action', 'TrimLines', 'Original'),
    'Supprimer les espaces en fin de ligne',
  );
});

test('catalog updates stay local to the next package snapshot', () => {
  const data = files('general');
  const first = messages(data, 'fr');
  const before = first('action', 'TrimLines', 'original');
  data.fr['action.TrimLines'] = 'Autre libellé';
  assert.equal(first('action', 'TrimLines', 'original'), before);
  assert.equal(
    messages(data, 'fr')('action', 'TrimLines', 'original'),
    'Autre libellé',
  );
  assert.equal(french('status', 'selected', 'raw', { count: -1 }), 'raw');
  assert.equal(french('status', 'selected', 'raw', { count: Infinity }), 'raw');
});

test('catalog names accept case and separator aliases and reject ambiguous locales', () => {
  const translate = (files, language = 'fr-CA') =>
    messages(files, language)('column', 'duration', 'Original');
  const label = { 'column.duration': 'Régional' };
  assert.equal(translate({ 'fr-ca': label }), 'Régional');
  assert.equal(translate({ pt_BR: label }, 'pt-BR'), 'Régional');
  assert.equal(translate({ zh_hant: label }, 'zh-TW'), 'Régional');
  assert.equal(
    translate({ 'fr--CA': label, fr: { 'column.duration': 'Parent' } }),
    'Parent',
  );
  for (const names of [
    ['fr_CA', 'fr-CA'],
    ['fr-CA', 'fr_CA'],
  ]) {
    assert.equal(
      translate({
        [names[0]]: label,
        [names[1]]: { 'column.duration': 'Alias' },
        fr: { 'column.duration': 'Parent' },
      }),
      'Parent',
    );
  }
});
