import { interfaceText } from '../i18n/interface.svelte';
import {
  arrangementGeometry,
  reviewSplit,
  reviewPair,
  minimum,
  refusal,
  presetArrangement,
  type Arrangement,
  type Panel,
  movePanel,
} from './arrangement';
import type { CueColumns } from '../cues/cue-columns';
import { clamp } from '../timeline/timeline';
import { paneLayout } from './pane-layout';
import {
  defaultLayout,
  layoutPresets,
  type LayoutPreset,
} from './layout-presets';
import { HideVideo, type HideVideoEffects } from '../dialogs/hide-video.svelte';
import { saveLayout, type Preferences } from '../client';
import type { WorkspacePreferences } from '../settings/workspace-preferences.svelte';
import type { DocumentSession } from '../document/document-session.svelte';

type Layout = Preferences['layout'];
const presets = Object.keys(layoutPresets) as LayoutPreset[];
interface Effects extends HideVideoEffects {
  preset: (preset: LayoutPreset) => void;
  error: (error: unknown) => void;
  visiblePanels?: () => { review: boolean; translation: boolean };
  arranged?: (panels: Panel[]) => void;
}
/** Mounted regions stay with their owners. Only placement and user sizes change. */
export class WorkspaceLayout {
  private current = $state<Layout>(defaultLayout());
  private userLayout: Layout = defaultLayout();
  private project = $state(false);
  private transition: Promise<void> | null = null;
  private video: HideVideo;
  private alive = true;
  private initialized = false;
  private changing = $state(false);
  private next: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private saving = false;
  private saveRequested = false;
  private pendingSave: Layout | null = null;
  constructor(
    private preferences: WorkspacePreferences,
    private subtitles: Pick<DocumentSession, 'cue'>,
    private effects: Effects,
    private write: typeof saveLayout = saveLayout,
  ) {
    this.video = new HideVideo(effects);
  }
  workspaceHeight = $state(600);
  workspaceWidth = $state(1084);
  viewportHeight = $state(720);
  editorBarHeight = $state(28);
  editorFooterHeight = $state(28);
  qualityReadoutHeight = $state(44);
  transportHeight = $state(0);
  waveToolbarHeight = $state(0);
  get custom() {
    return this.current.custom ?? null;
  }
  get remembered() {
    return this.project;
  }
  get projectSnapshot(): Layout | null {
    if (!this.project) return null;
    // Older project readers reject unknown PaneSizes fields. The preset
    // divider is personal. Custom rows already have a portable split field.
    const layout = structuredClone($state.snapshot(this.current));
    for (const preset of presets) delete layout[preset].cuesPct;
    return layout;
  }
  get arrangement(): Arrangement {
    const visible = this.effects.visiblePanels?.() ?? {
      review: false,
      translation: false,
    };
    if (this.custom) return this.custom;
    const value = presetArrangement(
      this.preset,
      this.wavePct,
      visible.review,
      visible.translation,
    );
    const row = value.rows.find(reviewPair);
    if (row) row.split = this.cuesPct;
    // Weights distribute space above panel minima, not total row heights.
    // Capture the actual preset geometry, including inherited preview sizes.
    const heights = this.panes.rows.map((row) => row.pixels);
    const extras = value.rows.map((row, index) =>
      Math.max(
        0,
        heights[index]! -
          Math.max(
            ...row.panels.map((panel) => minimum(panel, this.space).height),
          ),
      ),
    );
    const largest = Math.max(1, ...extras);
    value.rows.forEach((row, index) => {
      row.weight = (extras[index]! / largest) * 100;
    });
    return value;
  }
  get space() {
    return {
      width: Math.max(0, this.workspaceWidth - 16),
      height: Math.max(
        0,
        Math.min(this.workspaceHeight, this.viewportHeight - 60) - 16,
      ),
      editor: this.panes.editorMinimum,
      waveform: this.panes.previewMinimum,
      transport: this.panes.transportPixels,
    };
  }
  get geometry() {
    return arrangementGeometry(this.arrangement, this.space);
  }
  panelStyle(panel: Panel) {
    if (!this.custom) return '';
    const row = this.custom.rows.findIndex((row) => row.panels.includes(panel));
    if (row < 0)
      return panel === 'video'
        ? 'position:absolute;width:0;height:0;pointer-events:none;'
        : 'display:none;';
    const value = this.custom.rows[row]!;
    const column = value.panels.indexOf(panel);
    const split = reviewPair(value) ? this.reviewDivider!.value : value.split;
    const start = column === 0 ? 1 : split + 1;
    const end = value.panels.length === 1 || column === 1 ? 101 : split + 1;
    return `grid-area:${row * 2 + 1}/${start}/${row * 2 + 2}/${end};${value.panels.length === 2 ? (column === 0 ? 'margin-right:3px;' : 'margin-left:3px;') : ''}`;
  }
  async arrange(value: Arrangement) {
    const reason = refusal(value, this.space, interfaceText());
    if (reason) throw new Error(reason);
    await this.change(() => {
      this.current.custom = structuredClone(value);
      this.effects.arranged?.(value.rows.flatMap((row) => row.panels));
    });
  }
  async rememberForProject(value: boolean) {
    if (value === this.project) return;
    await this.change(() => {
      this.project = value;
      if (!value) this.current = structuredClone(this.userLayout);
      this.publishVisibility();
    }, false);
  }
  async restoreProject(
    value: Layout | null | undefined,
    check: () => void = () => {},
  ) {
    await this.change(() => {
      check();
      this.project = !!value;
      const restored = structuredClone(
        value ? $state.snapshot(value) : this.userLayout,
      );
      if (value)
        for (const preset of presets)
          restored[preset].cuesPct = this.userLayout[preset].cuesPct ?? null;
      this.current = restored;
      this.publishVisibility();
    }, false);
  }
  async synchronizeDocks(
    review: boolean,
    translation: boolean,
    preservePreset = false,
  ) {
    if (!this.custom || this.active) return;
    let next = structuredClone($state.snapshot(this.custom));
    for (const [panel, visible] of [
      ['review', review],
      ['translation', translation],
    ] as const) {
      const exists = next.rows.some((row) => row.panels.includes(panel));
      if (exists === visible) continue;
      if (!visible) {
        if (next.rows.flatMap((row) => row.panels).length === 1) {
          await this.select('timing');
          return;
        }
        next = movePanel(next, { panel, kind: 'hide' }, interfaceText());
      } else {
        const cueRow = next.rows.find(
          (row) => row.panels.length === 1 && row.panels[0] === 'cues',
        );
        if (cueRow) {
          cueRow.panels.push(panel);
          if (panel !== 'review') cueRow.split = 58;
        } else next.rows.push({ panels: [panel], split: 50, weight: 20 });
      }
    }
    if (JSON.stringify(next) === JSON.stringify($state.snapshot(this.custom)))
      return;
    if (refusal(next, this.space) && preservePreset) {
      // A review entry must preserve the chosen preset even when a custom grid
      // cannot fit another dock. Restore that preset's standard arrangement.
      await this.change(() => {
        this.current.custom = null;
      });
    } else if (refusal(next, this.space)) {
      // Opening a tool must reveal its actual owner. A standard dock is the
      // bounded fallback when a user's hidden panel cannot fit the viewport.
      await this.select(
        review ? 'review' : translation ? 'translation' : 'timing',
      );
    } else await this.arrange(next);
  }
  private publishVisibility() {
    if (this.custom)
      this.effects.arranged?.(this.custom.rows.flatMap((row) => row.panels));
    else this.effects.preset(this.preset);
  }
  get occluding() {
    return this.video.occluding;
  }
  get active() {
    return this.changing;
  }
  get preset() {
    return this.current.active;
  }
  get description() {
    return layoutPresets[this.preset];
  }
  get columns() {
    return this.current[this.preset].columns;
  }
  setColumns(value: CueColumns) {
    if (!this.alive || this.changing) return;
    // Column geometry stays inside the cue list. The chooser owns its own
    // HideVideo lifetime; reuse the existing save queue without moving panes.
    this.current[this.preset].columns = structuredClone($state.snapshot(value));
    this.scheduleSave();
  }
  get topPct() {
    return this.current[this.preset].topPct;
  }
  get editorPct() {
    return this.current[this.preset].editorPct;
  }
  get wavePct() {
    return this.current[this.preset].wavePct;
  }
  initialize(value: Layout) {
    if (this.initialized) return;
    this.initialized = true;
    if (JSON.stringify(value) === JSON.stringify($state.snapshot(this.current)))
      return;
    void this.change(() => {
      this.current = structuredClone($state.snapshot(value));
      this.userLayout = structuredClone($state.snapshot(value));
      this.publishVisibility();
    }, false).catch(() => {});
  }
  async select(preset: LayoutPreset) {
    await this.change(() => {
      this.current.custom = null;
      if (!this.current[preset].topResized)
        this.current[preset].topPct = this.topPct;
      this.current.active = preset;
      this.effects.preset(preset);
    }).catch(() => {});
  }
  async reset() {
    await this.change(() => {
      this.current.custom = null;
      this.effects.preset(this.preset);
      this.current[this.preset] = {
        ...structuredClone(this.description.defaults),
        columns: this.current[this.preset].columns,
      };
      if (this.project && this.userLayout[this.preset].cuesPct != null)
        this.savePresetSplit();
    }).catch(() => {});
  }
  get cuesPct() {
    return this.current[this.preset].cuesPct ?? 58;
  }
  get reviewDivider() {
    const index = this.custom?.rows.findIndex(reviewPair) ?? -1;
    if (this.custom && index === -1) return null;
    const row = this.custom?.rows[index];
    const reversed = row?.panels[0] === 'review';
    const width = Math.max(
      this.space.width,
      this.custom ? this.geometry.width : 0,
    );
    const split = reviewSplit(width, row?.split ?? this.cuesPct, reversed);
    return {
      ...split,
      reversed,
      width,
      placement: row
        ? `grid-row:${index * 2 + 1};grid-column:${split.value + 1};margin-left:-3px;width:6px;`
        : '',
    };
  }
  resizeReview(value?: number) {
    if (!this.alive || this.changing) return;
    const divider = this.reviewDivider;
    if (!divider) return;
    const pct =
      value == null
        ? divider.reversed
          ? 42
          : 58
        : reviewSplit(divider.width, value, divider.reversed).value;
    // This divider never moves video or changes row heights.
    const row = this.custom?.rows.find(reviewPair);
    if (row) {
      row.split = pct;
      this.scheduleSave();
    } else {
      this.current[this.preset].cuesPct = pct === 58 ? null : pct;
      this.savePresetSplit();
    }
  }
  private savePresetSplit() {
    // A project can override the active layout, columns and row heights.
    // Never copy those into personal preferences when saving this divider.
    const preset = this.preset;
    this.userLayout[preset].cuesPct = this.current[preset].cuesPct ?? null;
    this.queuePersonalSave();
  }
  resizeWaveform(value: number) {
    void this.change(() => {
      this.current[this.preset].wavePct = clamp(value, 20, 80);
    }).catch(() => {});
  }
  resizePreview(value: number) {
    void this.change(() => {
      this.current[this.preset].topPct = clamp(value, 10, 65);
      this.current[this.preset].topResized = true;
    }).catch(() => {});
  }
  resizeEditor(value: number) {
    void this.change(() => {
      this.current[this.preset].editorPct = clamp(100 - value, 10, 45);
    }).catch(() => {});
  }
  private dragging = false;
  private resume: (() => void) | null = null;
  beginDrag() {
    this.dragging = true;
    void this.change(() => {}, false).catch(() => {});
  }
  endDrag() {
    this.dragging = false;
    this.resume?.();
  }
  private change(apply: () => void, persist = true): Promise<void> {
    if (!this.alive) return Promise.resolve();
    this.saveRequested ||= persist;
    this.next = apply;
    this.resume?.();
    if (this.transition) return this.transition;
    this.changing = true;
    this.transition = this.drain().finally(() => {
      this.changing = false;
      this.transition = null;
    });
    return this.transition;
  }
  private async drain() {
    try {
      // Coalesce geometry while hiding, but wait through restore too. Project
      // restore callers await this same lifetime before publishing readiness.
      do {
        await this.video.open(() => {});
        while (this.alive && (this.next || this.dragging)) {
          if (!this.next) {
            await new Promise<void>((resolve) => {
              this.resume = resolve;
            });
            this.resume = null;
            continue;
          }
          const next = this.next;
          this.next = null;
          next();
          await this.effects.afterRender();
        }
        let failure: unknown;
        await this.video.close({
          hide: () => {},
          failed: (error) => {
            failure = error;
          },
        });
        if (failure !== undefined) throw failure;
      } while (this.alive && this.next);
      if (this.alive && this.saveRequested) {
        this.saveRequested = false;
        this.scheduleSave();
      }
    } catch (error) {
      this.next = null;
      this.saveRequested = false;
      if (this.alive) {
        this.effects.error(error);
        // One visibility reconciliation, including idle after a failed native
        // hide/restore. Reacknowledge current bounds; never replay the mutation.
        await this.video.close({
          hide: () => {},
          failed: this.effects.error,
          restoreWhenIdle: true,
        });
      }
      throw error;
    }
  }
  private scheduleSave() {
    if (this.project) return;
    this.userLayout = structuredClone($state.snapshot(this.current));
    this.queuePersonalSave();
  }
  private queuePersonalSave() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.pendingSave = structuredClone(this.userLayout);
      void this.flushSave();
    }, 250);
  }
  private async flushSave() {
    if (this.saving) return;
    this.saving = true;
    try {
      while (this.alive && this.pendingSave) {
        const value = this.pendingSave;
        this.pendingSave = null;
        if (
          !(await this.preferences.recovery.persistLayout(() =>
            this.write(value),
          ))
        )
          continue;
        // Acknowledgments never replace newer transient sizes.
        if (this.alive) this.preferences.acceptLayout(value);
      }
    } catch (error) {
      if (this.alive) this.effects.error(error);
    } finally {
      this.saving = false;
      if (this.alive && this.pendingSave) void this.flushSave();
    }
  }
  measureEditor(part: 'bar' | 'footer' | 'metrics', height: number) {
    if (part === 'bar') this.editorBarHeight = height;
    else if (part === 'footer') this.editorFooterHeight = height;
    else this.qualityReadoutHeight = height;
  }
  get panes() {
    return paneLayout({
      workspaceHeight: this.workspaceHeight,
      preset: this.preset,
      topPct: this.topPct,
      editorPct: this.editorPct,
      showQualityMetrics: this.preferences.showQualityMetrics,
      hasCue: !!this.subtitles.cue,
      editorBarHeight: this.editorBarHeight,
      editorFooterHeight: this.editorFooterHeight,
      qualityReadoutHeight: this.qualityReadoutHeight,
      transportHeight: this.transportHeight,
      waveToolbarHeight: this.waveToolbarHeight,
    });
  }
  dispose() {
    this.alive = false;
    this.endDrag();
    this.next = null;
    this.pendingSave = null;
    if (this.timer !== null) clearTimeout(this.timer);
    this.video.dispose();
  }
}
