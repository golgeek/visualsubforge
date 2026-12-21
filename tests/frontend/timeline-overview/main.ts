import { startInterface } from '../../../src/lib/i18n/interface.svelte';
import { mount } from 'svelte';
import Harness from './Harness.svelte';
import Reference from './Reference.svelte';
const target = document.getElementById('test');
if (!target) throw new Error('Missing test root');
const query = new URLSearchParams(location.search);
if (query.has('preview')) {
  startInterface(query.get('language') ?? 'en');
  document.documentElement.dataset.theme =
    query.get('theme') === 'light' ? 'light' : 'dark';
  mount(Reference, { target, props: { incomplete: query.has('partial') } });
} else mount(Harness, { target });
