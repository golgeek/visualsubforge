# Fast cue editing regression

Run `npm run dev` with pinned Node, then open
`http://localhost:1420/tests/frontend/fast-editing/`.
Expect **PASS: all 22 fast-editing checks**.

The real App and client use modeled IPC in an ordinary browser. Checks cover
immediate text focus, draft preservation before creating another cue, transport
while typing, immediate Escape commits and Enter refocus, held-Space timing with repeats, Escape/blur
cancellation, creation from a waveform selection, targeted row deletion without
seeking, waveform cue menu keyboard cancellation, short-Space pause, paused-Space start,
consecutive holds with retained waveform focus, and explicit Enter/text/Escape
transitions. The waveform pages on viewport exit during a held cue. A point
during a run keeps the focused row and the playback clock. A point during a
paused loop clears the edit range and preserves the loop and resume position.
Stop leaves the edit cursor available to replay or loop to EOF. A single list
click focuses a row; a double-click activates its range.

Timing previews retarget an active selection run before document commit. Escape
restores range and transport bounds, release makes one accepted edit, and Stop
prevents subsequent edits from reactivating playback. See `paused-seek.spec.ts`
for overlapping requests and frame/clock separation, and `live-loop.test.ts`
for range update coalescing. Native audio and frame presentation require the
separate desktop playback checks.
