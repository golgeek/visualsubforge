import { mount } from 'svelte';
import { startInterface } from '../../../src/lib/i18n/interface.svelte';
import ReleaseDialog from '../../../src/lib/authoring/ReleaseDialog.svelte';
import {
  emptyDocument,
  type ReleaseRequest,
  type ReleaseSummary,
} from '../../../src/lib/client';
import '@fontsource-variable/inter/wght.css';
import '../../../src/lib/ui/tokens.css';
import '../../../src/lib/ui/base.css';
const query = new URLSearchParams(location.search);
startInterface(query.get('language'));
const target = document.querySelector<HTMLElement>('#test')!;
let last: ReleaseSummary | null = null;
let active = '';
let race = query.has('race');
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    invoke: async (
      name: string,
      args: { id: string; request: ReleaseRequest },
    ) => {
      if (name === 'choose_file') return '/demo/release';
      if (name === 'release_cancel') {
        if (args.id === active) active = '';
        return null;
      }
      if (name === 'release_prepare') {
        active = args.id;
        const { recipe, episode, changes, approvals } = args.request;
        const exact = query.has('exact') && recipe.precision === 'exact';
        const replace = query.has('replace') && !approvals?.includes('digest');
        const corrected =
          changes?.[0]?.replacement === 'Tokyo' &&
          (!query.has('bulk') || changes[0].all);
        const blocked = recipe.files.some(
          (f) => f.enabled && !corrected && f.codec === 'windows-1252',
        );
        last = {
          blocked: blocked || exact || !!replace,
          omitted: 0,
          omittedIds: [],
          files: recipe.files.flatMap((f, index) => {
            if (!f.enabled) return [];
            const lossy = !corrected && f.codec === 'windows-1252';
            return [
              {
                index,
                name: f.pattern.replace('{episode}', episode),
                bytes: lossy ? 0 : 1000 - index * 320,
                cues: index === 0 ? 6 : 5,
                sample: [
                  '0–6000 ms · {\\an8\\pos(320,40)}West Gate',
                  '0–6000 ms · {\\an8}{\\pos(192,32)}<b>West Gate</b>',
                  '0–6000 ms · <b>West Gate</b>',
                  '0–6000 ms · West Gate',
                ][index]!,
                errors: lossy
                  ? ['encoding']
                  : index === 0 && replace
                    ? ['exists']
                    : [],
                path:
                  args.request.folder +
                  '/' +
                  f.pattern.replace('{episode}', episode),
                existing: index === 0 && query.has('replace') ? 'digest' : null,
                changes: index === 3 && corrected ? ['#5 · 東京 → Tokyo'] : [],
                proposal: lossy
                  ? {
                      index,
                      all: false,
                      cueId: '5',
                      original: '東京',
                      before: '東京',
                      replacement: '',
                    }
                  : null,
                issues: index
                  ? [
                      {
                        code: 'overlap',
                        count: 2,
                        severity: 'loss',
                        examples: [{ cueId: '2', detail: 'Where are you?' }],
                        message: 'Overlap',
                      },
                    ]
                  : exact
                    ? [
                        {
                          code: 'precision_required',
                          severity: 'blocked',
                          message: 'raw',
                          examples: [],
                          count: 1,
                        },
                      ]
                    : [],
                losses: lossy ? ['#5 · U+6771 東 · 東京'] : [],
                lossCount: lossy ? 1 : 0,
              },
            ];
          }),
        };
        return last;
      }
      if (
        name === 'release_publish' &&
        last &&
        active === args.id &&
        !last.blocked
      ) {
        const late = race;
        race = false;
        active = '';
        return last.files.map(({ name, index }) => ({
          name,
          index,
          error: late && index === 1 ? 'Already exists' : null,
        }));
      }
      throw new Error(name);
    },
  },
});
mount(ReleaseDialog, {
  target,
  props: {
    doc: {
      ...emptyDocument,
      generation: 1,
      loaded: true,
      path: '/demo/E03.ass',
      format: { name: 'ass', timeStepMs: 10, styles: [], scriptInfo: [] },
      cues: Array.from({ length: 6 }, (_, i) => ({
        id: i + 1,
        text: 'West Gate',
        startMs: 0,
        endMs: 6000,
      })),
    },
    saved: null,
    projectPath: query.get('project') ?? undefined,
    selected: 1,
    onremember: (recipe) => (target.dataset.recipe = JSON.stringify(recipe)),
    onclose: async () => {
      target.dataset.closed = 'yes';
    },
  },
});
