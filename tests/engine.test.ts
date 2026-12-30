import { describe, expect, it } from 'vitest'
import { demandAt, shape } from '../src/engine/demand.ts'
import { fromPsig, GasSolver, LOST_SERVICE_PSIG, orifice, psig, service, splitPipe } from '../src/engine/gas.ts'
import { coverage, leakField, placeGauges } from '../src/engine/sensing.ts'
import { SparseLDL } from '../src/engine/sparse.ts'
import type { Network, NetPipe } from '../src/engine/types.ts'

const node = (x: number, meters = 0) => ({ x, z: 0, street: 's', meters, base: 0, heatHome: 0, heatLarge: 0 })
const pipe = (a: number, b: number, length: number, d: number): NetPipe => ({ a, b, length, d, nominal: 4, material: 'pe', year: 2000, street: 's', road: 'local', flood: null, adt: 0, path: [0, 0, length, 0] })
const line = (): Network => ({ nodes: [node(0), node(1000, 1)], pipes: [pipe(0, 1, 1000, 0.1)], gates: [{ node: 0, name: 'g' }] })

describe('sparse LDL', () => {
  it('matches a dense solve on a random grid', () => {
    const w = 9, n = w * w
    const edges: [number, number][] = []
    for (let i = 0; i < n; i++) { if ((i + 1) % w) edges.push([i, i + 1]); if (i + w < n) edges.push([i, i + w]) }
    const ldl = new SparseLDL(n, edges)
    const dense = Array.from({ length: n }, () => new Float64Array(n))
    edges.forEach(([a, b], e) => {
      const g = 0.1 + ((e * 7919) % 97) / 10
      ldl.ax[ldl.diag[a]] += g; ldl.ax[ldl.diag[b]] += g; ldl.ax[ldl.off[e]] -= g
      dense[a][a] += g; dense[b][b] += g; dense[a][b] -= g; dense[b][a] -= g
    })
    ldl.ax[ldl.diag[0]] += 1; dense[0][0] += 1
    ldl.factor()
    const b = Float64Array.from({ length: n }, (_, i) => Math.sin(i))
    const x = ldl.solve(b, new Float64Array(n))
    for (let i = 0; i < n; i++) expect(dense[i].reduce((s, v, j) => s + v * x[j], 0)).toBeCloseTo(b[i], 8)
  })
})

describe('gas flow', () => {
  it('reproduces the closed-form single-pipe answer', () => {
    const net = line()
    const q = 0.05
    const s = new GasSolver(net).solve({ demand: Float64Array.of(0, q), gates: [fromPsig(60)] })
    // Written out independently of the solver: P₁² − P₂² = f (L/D) (ρₛQ/A)² ZRT
    const R = 8.314462 / 0.01738, rho = 101325 / (R * 288.15), A = Math.PI * 0.05 ** 2
    const Re = (4 * rho * q) / (Math.PI * 0.1 * 1.07e-5)
    let f = 0.02 // Colebrook, iterated the textbook way
    for (let i = 0; i < 50; i++) f = (-2 * Math.log10(1.5e-6 / 0.1 / 3.7 + 2.51 / (Re * Math.sqrt(f)))) ** -2
    const drop = f * (1000 / 0.1) * ((rho * q) / A) ** 2 * 0.99 * R * 283.15
    expect(s.converged).toBe(true)
    expect(s.p[1]).toBeCloseTo(Math.sqrt(fromPsig(60) ** 2 - drop), 1)
    expect(s.q[0]).toBeCloseTo(q, 9)
  })
  it('splits flow evenly around a symmetric loop', () => {
    const net: Network = { nodes: [node(0), node(1), node(2), node(3, 1)], pipes: [pipe(0, 1, 500, 0.1), pipe(0, 2, 500, 0.1), pipe(1, 3, 500, 0.1), pipe(2, 3, 500, 0.1)], gates: [{ node: 0, name: 'g' }] }
    const s = new GasSolver(net).solve({ demand: Float64Array.of(0, 0, 0, 0.08), gates: [fromPsig(60)] })
    expect(s.q[0]).toBeCloseTo(0.04, 8)
    expect(s.q[1]).toBeCloseTo(0.04, 8)
  })
  it('stops serving what it cannot push, instead of inventing pressure', () => {
    const s = new GasSolver(line()).solve({ demand: Float64Array.of(0, 5), gates: [fromPsig(60)] })
    expect(s.served[1]).toBeLessThan(2)
    expect(psig(s.p[1])).toBeGreaterThan(LOST_SERVICE_PSIG)
    expect(psig(s.p[1])).toBeLessThan(15)
  })
  it('drains an island when its only main is shut', () => {
    const s = new GasSolver(line()).solve({ demand: Float64Array.of(0, 0.05), gates: [fromPsig(60)], closed: new Set([0]) })
    expect(s.served[1]).toBeLessThan(1e-4)
  })
  it('settles a transient onto the steady answer', () => {
    const solver = new GasSolver(line())
    const gates = [fromPsig(60)], demand = Float64Array.of(0, 0.02)
    const leaks = [{ node: 1, hole: 0.03 }]
    let s = solver.solve({ demand, gates })
    const before = s.p[1]
    s = solver.solve({ demand, gates, leaks, from: s, dt: 0.5 })
    const steady = solver.solve({ demand, gates, leaks })
    expect(s.p[1]).toBeLessThan(before)
    expect(s.p[1]).toBeGreaterThan(steady.p[1])
    for (let i = 0; i < 200; i++) s = solver.solve({ demand, gates, leaks, from: s, dt: 5 })
    expect(Math.abs(s.p[1] - steady.p[1])).toBeLessThan(5)
  })
  it('jets choke: escape scales with absolute pressure once sonic', () => {
    expect(orifice(fromPsig(60), 0.01) / orifice(fromPsig(30), 0.01)).toBeCloseTo(fromPsig(60) / fromPsig(30), 6)
    expect(orifice(101_325, 0.01)).toBe(0)
  })
  it('service falls smoothly from full to none', () => {
    expect(service(fromPsig(15))[0]).toBe(1)
    expect(service(fromPsig(10))[0]).toBeCloseTo(0.5, 6)
    expect(service(fromPsig(5))[0]).toBe(0)
  })
  it('splitting a pipe changes nothing', () => {
    const net = line()
    const cut = splitPipe(net, 0, 0.37)
    const gates = [fromPsig(60)]
    const a = new GasSolver(net).solve({ demand: Float64Array.of(0, 0.05), gates })
    const b = new GasSolver(cut.net).solve({ demand: Float64Array.of(0, 0.05, 0), gates })
    expect(b.p[1]).toBeCloseTo(a.p[1], 1)
    expect(cut.net.nodes[cut.node].x).toBeCloseTo(370, 6)
  })
})

describe('demand', () => {
  it('is colder-is-more and averages out over a day', () => {
    const net = line()
    net.nodes[1].heatHome = 1
    expect(demandAt(net, { tempF: 0, hour: 7 })[1]).toBeGreaterThan(demandAt(net, { tempF: 30, hour: 7 })[1])
    const mean = Array.from({ length: 24 }, (_, h) => shape('home', h)).reduce((a, b) => a + b) / 24
    expect(mean).toBeCloseTo(1, 9)
  })
})

describe('sensing', () => {
  it('greedy never does worse with more gauges, and coverage agrees with the curve', () => {
    const net: Network = { nodes: Array.from({ length: 12 }, (_, i) => node(i * 400, 1)), pipes: Array.from({ length: 11 }, (_, i) => pipe(i, i + 1, 400, 0.08)), gates: [{ node: 0, name: 'g' }] }
    const solver = new GasSolver(net)
    const s = solver.solve({ demand: new Float64Array(12).fill(0.002), gates: [fromPsig(60)] })
    const bits = new Uint8Array(18)
    for (let i = 0; i < 12; i++) {
      const t = solver.solve({ demand: s.asked, gates: [fromPsig(60)], leaks: [{ node: i, hole: 0.012 }] })
      for (let j = 0; j < 12; j++) if (s.p[j] - t.p[j] > 3000) bits[(i * 12 + j) >> 3] |= 1 << ((i * 12 + j) & 7)
    }
    const f = leakField(net, bits)
    const { nodes, curve } = placeGauges(f, 6)
    for (let i = 1; i < curve.length; i++) expect(curve[i]).toBeGreaterThanOrEqual(curve[i - 1])
    expect(coverage(f, nodes).share).toBeCloseTo(curve.at(-1)!, 9)
  })
})
