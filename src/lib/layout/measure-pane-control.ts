import { createContext } from 'svelte';

export const [getPaneMeasurements, setPaneMeasurements] =
  createContext<PaneMeasurements>();

/** One set per workspace, scoped to mounted controls. */
export class PaneMeasurements {
  private controls = new Set<() => void>();

  flush() {
    for (const measure of this.controls) measure();
  }

  observe = (node: HTMLElement, measured: (height: number) => void) => {
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      measured(Math.ceil(node.getBoundingClientRect().height));
    };
    this.controls.add(measure);
    const observer = new ResizeObserver(() => {
      // Resize an ancestor grid outside the current observer delivery.
      if (!frame) frame = requestAnimationFrame(measure);
    });
    observer.observe(node);
    return {
      destroy: () => {
        this.controls.delete(measure);
        observer.disconnect();
        cancelAnimationFrame(frame);
      },
    };
  };
}
