import { mount } from 'svelte';
import { startInterface } from '../../../src/lib/i18n/interface.svelte';
import TimingGroups from '../../../src/lib/quality/TimingGroups.svelte';
import { emptyDocument } from '../../../src/lib/client';
import '@fontsource-variable/inter/wght.css';
import '../../../src/lib/ui/tokens.css';
import '../../../src/lib/ui/base.css';

const query = new URLSearchParams(location.search);
startInterface(query.get('language'));
const target = document.querySelector<HTMLElement>('#test')!;
mount(TimingGroups, {
  target,
  props: {
    doc: {
      ...emptyDocument,
      generation: 1,
      loaded: true,
      groupsConflict: query.has('conflict'),
      cues: [
        { id: 1, startMs: 0, endMs: 6000, style: 'Title', text: 'West Gate' },
        {
          id: 2,
          startMs: 1000,
          endMs: 3000,
          style: 'Default',
          text: 'Where are you?',
        },
        {
          id: 3,
          startMs: 2900,
          endMs: 5000,
          style: 'Default',
          text: 'On the train.',
        },
      ],
    },
    selected: 1,
    groupIds: query.has('selection') ? [1, 3] : null,
    playhead: 2950,
    frameRate: 24,
    onclose: async () => {
      target.dataset.closed = 'yes';
    },
    onjump: async (_, id, start, end) => {
      target.dataset.jump = [id, start, end].join(',');
    },
    onapply: async (_, rows) => {
      target.dataset.groups = JSON.stringify(rows);
      return true;
    },
  },
});
