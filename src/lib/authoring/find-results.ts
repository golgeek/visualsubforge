import { interfaceText } from '../i18n/interface.svelte';
import type { TextSession } from './text-session.svelte';
import type { TextView } from '../client';

const pageSize = 100;
type Row = TextView['rows'][number];
export type FindMatch = {
  cueId: number;
  start: number;
  end: number;
  position: number;
  revision: number;
};

// Keep one cue page and its absolute match position. A row can have zero
// matches (oversized source) or more matches than fit in its first projection.
export class FindResults {
  private first = 0;
  constructor(private session: TextSession) {}

  private get page() {
    const view = this.session.view;
    if (
      !this.session.current ||
      view?.phase !== 'reviewing' ||
      this.session.error
    )
      throw new Error(
        this.session.detail ||
          this.session.error ||
          interfaceText().t('find:changed'),
      );
    return view;
  }

  private count() {
    return this.page.rows.reduce((sum, row) => sum + row.matchCount, 0);
  }

  private async load(offset: number) {
    const before = this.page;
    const after = this.first + this.count();
    await this.session.page(offset);
    const page = this.page;
    if (page.offset === before.offset)
      throw new Error(interfaceText().t('find:pageUnavailable'));
    if (offset === 0) this.first = 0;
    else if (offset + page.rows.length === page.total)
      this.first = page.matches - this.count();
    else
      this.first = offset < before.offset ? this.first - this.count() : after;
  }

  private async matches(row: Row, offset: number) {
    const found = offset
      ? await this.session.matches(row.cueIndex, offset)
      : row.matches;
    if (!found.length)
      throw new Error(interfaceText().t('find:pageUnavailable'));
    return found;
  }

  // A committed correction may remove a match or change its length. Resume
  // from the live caret in the new source, never the old selection's offsets.
  async insertion(cueIndex: number, caret: number) {
    if (this.page.offset) await this.load(0);
    for (;;) {
      let position = this.first;
      for (const row of this.page.rows) {
        if (row.cueIndex > cueIndex) return position;
        if (row.cueIndex === cueIndex) {
          // An individual cue can contain hundreds of pages of matches.
          let low = 0;
          let high = Math.ceil(row.matchCount / pageSize);
          while (low < high) {
            const middle = Math.floor((low + high) / 2);
            const matches = await this.matches(row, middle * pageSize);
            const next = matches.findIndex((match) => match.start >= caret);
            if (next === -1) low = middle + 1;
            else if (next === 0 && low < middle) high = middle;
            else return position + middle * pageSize + next;
          }
          return position + Math.min(low * pageSize, row.matchCount);
        }
        position += row.matchCount;
      }
      const offset = this.page.offset + this.page.rows.length;
      if (offset >= this.page.total) return position;
      await this.load(offset);
    }
  }

  async at(index: number): Promise<FindMatch> {
    const { matches, total, key } = this.page;
    const position = (index + matches) % matches;
    if (position === 0 && this.first > 0) await this.load(0);
    if (position === matches - 1 && this.first + this.count() < matches)
      await this.load(Math.floor((total - 1) / pageSize) * pageSize);
    while (position < this.first)
      await this.load(Math.max(0, this.page.offset - pageSize));
    while (position >= this.first + this.count())
      await this.load(this.page.offset + this.page.rows.length);
    let offset = position - this.first;
    for (const row of this.page.rows) {
      if (offset < row.matchCount) {
        const base = Math.floor(offset / pageSize) * pageSize;
        const match = (await this.matches(row, base))[offset - base]!;
        return {
          cueId: row.cueId,
          position,
          revision: key.revision,
          start: match.start,
          end: match.end,
        };
      }
      offset -= row.matchCount;
    }
    throw new Error(interfaceText().t('find:unavailable'));
  }
}
