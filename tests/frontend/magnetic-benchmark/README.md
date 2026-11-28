# Magnetic drag benchmark

From the repository root with the pinned Node toolchain and Playwright Chromium installed, run:

```sh
source ~/.nvm/nvm.sh && nvm use
npm ci
node scripts/magnetic-benchmark.mjs
```

The runner builds the production Waveform, CueTiming, TimingGesture and TimelineView into an isolated directory, starts a local preview server and drives captured mouse drags through Playwright. Document and media commands return modeled ASS and paused-media snapshots. Results are milliseconds in `target/magnetic-benchmark/receipt.json`. This opt-in measurement has no CI timing threshold.

Each 1000 × 160 px waveform covers 10,000 seconds, with 1,250 cuts, 10 ms nonoverlapping cues, and the enabled default snap settings. The three densities use the same screen coordinates. The edge handle extends a cue end to the right, and the range drag moves both snap queries through the production handler. Each measured query must select a target.

For each size and gesture, the runner discards five warm-up captures and measures 50 pointerdowns. It then records five warm-up moves and 50 measured moves within a continuous drag. The start column covers the synchronous pointerdown handler. Index build time is its measured subset. Snap time sums the production calls for one move (one edge or two range endpoints). Frame time runs from pointermove capture through a task posted from the following animation frame. It includes rendering work and scheduling delay. The separate Node sample uses the same end drag and a prebuilt index. The receipt gives nearest-rank median, p95 and maximum for each series.

To compare an earlier revision, check out that revision in an isolated directory and copy this benchmark directory and `scripts/magnetic-benchmark.mjs` from the revision being measured. Run the same commands there. The runner detects the linear and indexed APIs. Keep each build's dependencies inside its checkout and save both receipts.
