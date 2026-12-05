# Waveform input regression

With pinned Node, run `npm run test:browser -- --grep "workflow: waveform-selection"`. The same receipt is visible at `/tests/frontend/waveform-selection/` on the Vite dev server.

The production waveform handles synthetic pointer and keyboard events with real Svelte, canvas and ResizeObserver delivery. The fixture models pointer capture. It checks millisecond point placement, snap and Alt bypass, overlap hit order, double-click activation, secondary press with a retained range, wheel and middle-drag navigation, and cancellation on capture loss, Escape, blur, resize, replacement or unmount. Free and cue-bound ranges with identical timestamps take different Shift paths. A bound Shift gesture requests a 10 ms end adjustment through the timing callback. The fixture also verifies unchanged cue and warning pixels while the playhead moves.

The [workspace fixture](../fast-editing/) exercises the same component with modeled document and playback IPC. Native frame timing, audible playback, operating-system gestures and Rust history require their own checks.

The snapped-frame browser test uses a 2.099 s click next to a 2.100 s cut. A stopped preview, Set Start and Create Cue use the snapped frame. Running and paused runs keep their positions.
