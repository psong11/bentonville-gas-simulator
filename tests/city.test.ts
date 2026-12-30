import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { demandAt, outcome } from '../src/engine/demand.ts'
import { fromPsig, GasSolver, PSI, splitPipe } from '../src/engine/gas.ts'
import { FLOOR_PSI, heard, HOLES, leakField } from '../src/engine/sensing.ts'
import type { Network } from '../src/engine/types.ts'

const read = (f: string) => JSON.parse(readFileSync(new URL(`../public/city/${f}`, import.meta.url), 'utf8'))
const net = read('network.json') as Network
const gates = net.gates.map(() => fromPsig(60))
const solver = new GasSolver(net)

describe('the Bentonville model', () => {
  it('is one connected network with sane pipes', () => {
    const seen = new Set([net.gates[0].node])
    const adj = net.nodes.map(() => [] as number[])
    for (const p of net.pipes) { adj[p.a].push(p.b); adj[p.b].push(p.a); expect(p.length).toBeGreaterThan(5); expect(p.d).toBeGreaterThan(0.04) }
    const stack = [...seen]
    while (stack.length) for (const j of adj[stack.pop()!]) if (!seen.has(j)) { seen.add(j); stack.push(j) }
    expect(seen.size).toBe(net.nodes.length)
  })
  it('conserves mass at every junction, in mild and brutal cold', () => {
    for (const tempF of [70, 38, 0, -20]) {
      const s = solver.solve({ demand: demandAt(net, { tempF, hour: 7 }), gates })
      const supplied = s.gate.reduce((a, b) => a + b, 0), served = s.served.reduce((a, b) => a + b, 0)
      expect(s.converged).toBe(true)
      expect(s.residual).toBeLessThan(1e-4)
      expect(Math.abs(supplied - served) / served).toBeLessThan(1e-4)
    }
  })
  it('meets its design morning and nothing exceeds gate pressure', () => {
    const s = solver.solve({ demand: demandAt(net, { tempF: 0, hour: 7 }), gates })
    expect(outcome(net, s).minPsig).toBeGreaterThan(25)
    expect(Math.max(...s.p)).toBeLessThanOrEqual(fromPsig(60) + 1)
  })
  it('still converges when a gate is lost on the coldest morning and thousands drop out', () => {
    for (let g = 0; g < 3; g++) {
      const s = solver.solve({ demand: demandAt(net, { tempF: 0, hour: 7 }), gates: gates.map((p, i) => (i === g ? null : p)) })
      expect(s.converged).toBe(true)
      expect(s.gate[g]).toBe(0)
    }
  })
  it('shipped leak maps match a fresh solve', () => {
    const n = net.nodes.length, bits = new Uint8Array(readFileSync(new URL('../public/city/leaks.bin', import.meta.url)))
    const size = Math.ceil((n * n) / 8)
    const demand = demandAt(net, { tempF: 38, hour: 8 }), base = solver.solve({ demand, gates })
    for (const [h, i] of [[0, 120], [1, 500], [2, 800]]) {
      const s = solver.solve({ demand, gates, from: base, leaks: [{ node: i, hole: HOLES[h] * 0.0254 }] })
      const f = leakField(net, bits.subarray(h * size, (h + 1) * size))
      for (let j = 0; j < n; j++) expect(heard(f, i, j)).toBe(base.p[j] - s.p[j] >= FLOOR_PSI * PSI ? 1 : 0)
    }
  })
  it('a strike never raises pressure anywhere', () => {
    const cut = splitPipe(net, 300, 0.5), sv = new GasSolver(cut.net)
    const demand = demandAt(cut.net, { tempF: 38, hour: 8 })
    const a = sv.solve({ demand, gates }), b = sv.solve({ demand, gates, leaks: [{ node: cut.node, hole: 0.05 }] })
    for (let i = 0; i < a.p.length; i++) expect(b.p[i]).toBeLessThanOrEqual(a.p[i] + 1)
    expect(b.leak[0]).toBeGreaterThan(0)
  })
})
