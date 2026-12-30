/**
 * Opens a hole at every junction, one at a time, on an ordinary December
 * morning, re-solves the whole network, and records which junctions see their
 * pressure move by more than the noise floor. One process per hole size.
 *
 *   tsx scripts/leaks.ts          all sizes in parallel, then joined
 */
import { fork } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { demandAt } from '../src/engine/demand.ts'
import { fromPsig, GasSolver, GATE_PSIG, PSI } from '../src/engine/gas.ts'
import { FLOOR_PSI, HOLES } from '../src/engine/sensing.ts'
import type { Network } from '../src/engine/types.ts'

const OUT = new URL('../public/city/', import.meta.url).pathname
const TMP = new URL('../data/raw/', import.meta.url).pathname
const which = process.argv[2]
if (which === undefined) {
  await Promise.all(HOLES.map((_, h) => new Promise<void>((ok, no) => fork(new URL(import.meta.url).pathname, [String(h)]).on('exit', (c) => (c ? no(new Error(`hole ${h} failed`)) : ok())))))
  writeFileSync(OUT + 'leaks.bin', Buffer.concat(HOLES.map((_, h) => readFileSync(`${TMP}leaks-${h}.bin`))))
} else {
  const h = Number(which)
  const net = JSON.parse(readFileSync(OUT + 'network.json', 'utf8')) as Network
  const n = net.nodes.length
  const solver = new GasSolver(net)
  const demand = demandAt(net, { tempF: 38, hour: 8 })
  const gates = net.gates.map(() => fromPsig(GATE_PSIG))
  const base = solver.solve({ demand, gates })
  const bits = new Uint8Array(Math.ceil((n * n) / 8))
  let rough = 0
  let any = 0
  for (let i = 0; i < n; i++) {
    const s = solver.solve({ demand, gates, from: base, leaks: [{ node: i, hole: HOLES[h] * 0.0254 }] })
    if (!s.converged) rough++
    let hit = false
    for (let j = 0; j < n; j++) if (base.p[j] - s.p[j] >= FLOOR_PSI * PSI) { bits[(i * n + j) >> 3] |= 1 << ((i * n + j) & 7); hit = true }
    if (hit) any++
  }
  writeFileSync(`${TMP}leaks-${h}.bin`, bits)
  console.log(`${HOLES[h]} in: ${any}/${n} sites show up on some gauge; ${rough} solves did not converge`)
}
