# Dynamic teaching format: Phase 7.1

Minima still accepts the current Board V1 and plain text. Add optional `d` to a Board V1 object; keep title, prose/math, and usable fallback visuals in the ordinary board. Dot + Slack wraps the same board object in its existing correlated final envelope. No provider is asked to emit `d` yet.

```json
{"v":1,"hidden":["block-0","arrow"],"visuals":[{"id":"panel","k":"svg","alt":"A direction arrow","nodes":[{"id":"arrow","k":"line","a":[20,40],"b":[180,40]}]}],"actions":[{"id":"block-0","k":"write","c":0,"at":0,"to":450},{"id":"arrow","k":"show","c":0,"at":650}]}
```

- **Elements:** `title`, actual `block-N` slots, `notes` and `visual` (when present) retain their IDs. New visuals and nodes have unique short IDs across the lesson. `hidden` defines initial state for the future live renderer only.
- **Visuals:** `svg` allows basic shapes, labels and ink with optional authored strokes. `3d` allows sphere/box/segment/label data that a future Three.js adapter can draw; there are no shaders, cameras supplied as code, URLs or arbitrary loaders. `ref` is an inert component key and positive revision, with accessible description and the ordinary board as fallback. Component lookup/storage is deliberately not implemented.
- **Actions:** `show`, `hide`, `focus`, `write`, `move` and `transform`. Each targets an existing ID with compatible geometry. `by` is a 2D/3D translation; `rotate` is 2D degrees or an XYZ triple, and `scale` is a multiplier. Use a later action to change a highlight or reveal state. Stable tie order is author order.
- **Timing:** `c` is a zero-based index into the existing narration array. `at` and optional `to` are integer thousandths of that cue. The pure `teachingCueActions` adapter maps them to milliseconds once the actual audio duration is known. No generated wall-clock or language-specific timing, no change to voice payload/cache.
- **Fallback and bounds:** The legacy board still has its 4,000-character budget; the optional extension is separately bounded to 6,000 compact characters, four visuals and 60 actions, inside the existing raw parser limit. Transports may impose stricter limits. Unknown versions, invalid references or malformed instructions are dropped without losing the legacy board/narration. The narration entry point withholds dynamic data if sanitizing speech removes a cue, to avoid misaligned timing.

## Phase 7.2: Natural writing

Connect the existing player media/sample clock to a pure action-state reducer and implement reveal/focus and 2D writing first. Reserve board layout, keep typeset math atomic, use authored paths when available, and rebuild state from time for repeatable seek/replay. Pause visual progression during buffering; respect playback rate and reduced motion. Keep static presentation useful without audio. Add Three.js rendering and a local versioned scientific component catalog later. Phase 7.1 did not execute or render dynamic instructions.

The writing renderer now keeps the final layout mounted and paints soft weighted word masks without changing the text. It consumes the existing cue targets and optional dynamic write/show windows, using the existing player sample clock. When streaming duration is unknown it uses a conservative, monotonic estimate until the actual samples are known. No word timestamps or additional provider calls are required. Select a playback speed before playing or replaying.

Math blocks may supply optional steps (two to eight complete LaTeX expressions) alongside their fallback latex. Each row renders independently and stays atomic during writing. SVG ink nodes can use authored stroke paths, supported mathematical glyphs, or the built-in underline, circle and arrow marks. Other annotation labels fall back to visible text. Motion, transformations and construction of scientific diagrams are not enabled in this phase.
