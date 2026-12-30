/**
 * Shuts every main once, on the design morning, and records who loses gas.
 * Too slow to do live (1,240 full solves), so it ships as data.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { demandAt, outcome } from '../src/engine/demand.ts'
import { fromPsig, GasSolver, GATE_PSIG } from '../src/engine/gas.ts'
import type { Network } from '../src/engine/types.ts'

const OUT = new URL('../public/city/', import.meta.url).pathname
const net = JSON.parse(readFileSync(OUT + 'network.json', 'utf8')) as Network
const { design } = JSON.parse(readFileSync(OUT + 'city.json', 'utf8'))
const solver = new GasSolver(net)
const demand = demandAt(net, design)
const gates = net.gates.map(() => fromPsig(GATE_PSIG))
const base = solver.solve({ demand, gates })
let rough = 0
const lost = net.pipes.map((_, e) => {
  const s = solver.solve({ demand, gates, closed: new Set([e]), from: base })
  if (!s.converged) rough++
  const o = outcome(net, s)
  return o.out + o.weak
})
writeFileSync(OUT + 'cuts.json', JSON.stringify({ design, lost }))
const top = lost.map((v, e) => ({ v, e })).sort((a, b) => b.v - a.v)
console.log(`${lost.filter((v) => v === 0).length} of ${lost.length} mains can be shut with nobody noticing; ${rough} solves did not fully converge`)
for (const { v, e } of top.slice(0, 12)) console.log(v, net.pipes[e].street, net.pipes[e].nominal + '"', net.pipes[e].year, net.pipes[e].material)
