# Odorless

The gas network under Bentonville, Arkansas, as a story you scroll and a simulator you can run.

On December 17, 2025, a smell emptied Walmart's Home Office and Bentonville High School. There was no leak: a crew had added too much odorant. Odorless peels the streets back to show why a modern gas network still depends on people's noses, then hands over the controls.

```bash
npm install
npm run dev      # http://localhost:5180
npm test
npm run build
```

Everything runs in the browser except the optional assistant, which needs an Anthropic key. Copy `.env.example` to `.env`, or run `ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart`.

## What's real

| | |
|---|---|
| Real | Streets, buildings, addresses, terrain, water, flood zones, traffic counts |
| Computed | Pressure and flow in every main, solved live from compressible-flow physics |
| Estimated | Pipe routes (they follow streets), sizes, ages, materials, gate locations, building heights, hourly heating patterns |

This is not Black Hills Energy's map. Never use it for digging or any safety decision. Call 811 before you dig. If you smell gas, leave, then call 911 and your utility.

## How the physics works

Each main obeys isothermal compressible flow, `P₁² − P₂² = K·f(Q)·Q·|Q|`, with Colebrook friction. Gas in equals gas out at every junction. Homes get full service above 15 psi and none below 5. Holes leak through a choked orifice.

In terms of P², the network is the gradient of one convex function, so the solver walks downhill to the only answer there is, even while thousands of customers are dropping out. A solve takes a few milliseconds. Elevation's effect on gas pressure is left out.

Two answers are worked out ahead of time and shipped as data: who loses gas when each of the 1,240 mains is shut at 0°F, and which junctions would notice a leak at every other junction, for five hole sizes.

## Layout

| Path | |
|---|---|
| `src/engine` | Solver, demand, gauge placement. No browser code. |
| `src/scene` | three.js city, ground reveal, mains, camera |
| `src/story`, `src/lab`, `src/ask` | The story, the simulator, the assistant |
| `src/store.ts` | All state. Changing the physics triggers a new solve. |
| `api/ask.ts` | The assistant's one server function |
| `scripts` | Builds `public/city` from public records: `npm run data:fetch && npm run data:build` |

## Sources

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL). City of Bentonville GIS, FEMA, ARDOT, US Census Bureau, USGS 3DEP. Events: [4029 News](https://www.4029tv.com/article/bentonville-natural-gas-lines/69798617), [KNWA](https://www.nwahomepage.com/news/black-hills-energy-explains-cause-of-natural-gas-odor-in-bentonville/), [Northwest Arkansas Democrat-Gazette](https://www.nwaonline.com/news/2021/feb/16/thousands-endure-frigid-temperatures-without-heat/). Odorant rule: [49 CFR 192.625](https://www.law.cornell.edu/cfr/text/49/192.625).
