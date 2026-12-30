# Odorless (Bentonville gas simulator 2.0)

Vite + React + TypeScript + three.js, all client-side. `api/ask.ts` is the only server code. README has the commands and layout.

- Engine is SI and absolute pressure inside; the interface shows psi (gauge) and °F.
- Story numbers come from the live solver. If you type a number into copy, add a test for it in `tests/app.test.ts`.
- `public/city` is generated. `cuts.json` and `leaks.bin` are only valid for the `network.json` they were solved with: run all of `data:build` or none of it.
- The network is a reconstruction. Never present it as the utility's, and keep the 811/911 note.
- three.js shares shader programs between materials whose `onBeforeCompile` source matches. `surface()` sets `customProgramCacheKey` for that reason; keep it.
- The assistant's tools run in the browser (`src/ask/tools.ts`); names and schemas live in `api/ask.ts`. Change both together. Its history is append-only.
- Check visual changes in real Chrome at 1440 and 390 wide.
