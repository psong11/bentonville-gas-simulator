import type { City } from './city.ts'
import { demandAt, outcome, type Outcome } from './engine/demand.ts'
import { fromPsig, GATE_PSIG, GasSolver, psig, splitPipe } from './engine/gas.ts'
import { coverage, everywhere, HOLES, type LeakField, leakField, placeGauges } from './engine/sensing.ts'
import type { Network, State } from './engine/types.ts'

export const INCH = 0.0254
export const M3H = 3600

export interface Strike { pipe: number; t: number; hole: number }
export interface Setup {
  tempF: number
  hour: number
  /** Which gates are supplying. */
  gates: boolean[]
  strike: Strike | null
  /** Mains with both end valves shut. */
  shut: number[]
}
export interface Result {
  net: Network
  state: State
  out: Outcome
  /** The struck point and how fast it's losing gas, std m³/h. */
  strike: { node: number; loss: number; x: number; z: number; psig: number } | null
}

/** Owns the solvers. One question in, one answer out, about 3 ms each. */
export class Sim {
  readonly city: City
  readonly net: Network
  private base: GasSolver
  private split: { key: string; solver: GasSolver; node: number } | null = null
  private fields = new Map<number, LeakField>()
  private plans = new Map<number, ReturnType<typeof placeGauges>>()
  private distances = new Map<string, Float64Array>()

  constructor(city: City) {
    this.city = city
    this.net = city.net
    this.base = new GasSolver(city.net)
  }

  run(s: Setup): Result {
    let solver = this.base, node = -1
    const struck = s.strike && !s.shut.includes(s.strike.pipe) ? s.strike : null
    if (struck) {
      const key = `${struck.pipe}:${struck.t}`
      if (this.split?.key !== key) {
        const cut = splitPipe(this.net, struck.pipe, struck.t)
        this.split = { key, solver: new GasSolver(cut.net), node: cut.node }
      }
      solver = this.split.solver
      node = this.split.node
    }
    const net = solver.net
    const state = solver.solve({
      demand: demandAt(net, s),
      gates: s.gates.map((on) => (on ? fromPsig(GATE_PSIG) : null)),
      closed: new Set(s.shut),
      leaks: struck ? [{ node, hole: struck.hole * INCH }] : [],
    })
    return {
      net, state, out: outcome(net, state),
      strike: struck ? { node, loss: state.leak[0] * M3H, x: net.nodes[node].x, z: net.nodes[node].z, psig: psig(state.p[node]) } : null,
    }
  }

  /** Lowest customer pressure at each hour of the day, everything else held. */
  day(s: Setup): { low: number[]; short: number[] } {
    const low: number[] = [], short: number[] = []
    for (let hour = 0; hour < 24; hour++) {
      const { out } = this.run({ ...s, hour })
      low.push(Math.max(0, out.minPsig))
      short.push(out.out + out.weak)
    }
    return { low, short }
  }

  /** Metres of main between each junction and the nearest open gate. */
  distance(gates: boolean[], shut: number[]): Float64Array {
    const key = `${gates}|${shut}`
    const hit = this.distances.get(key)
    if (hit) return hit
    const { nodes, pipes } = this.net
    const d = new Float64Array(nodes.length).fill(Infinity)
    const near: [number, number][][] = nodes.map(() => [])
    const closed = new Set(shut)
    pipes.forEach((p, e) => { if (!closed.has(e)) { near[p.a].push([p.b, p.length]); near[p.b].push([p.a, p.length]) } })
    const todo = this.net.gates.filter((_, i) => gates[i]).map((g) => g.node)
    for (const n of todo) d[n] = 0
    // Label-correcting search: plenty for a thousand junctions.
    for (let i = 0; i < todo.length; i++) {
      const a = todo[i]
      for (const [b, L] of near[a]) if (d[a] + L < d[b] - 1e-6) { d[b] = d[a] + L; todo.push(b) }
    }
    if (this.distances.size > 40) this.distances.clear()
    this.distances.set(key, d)
    return d
  }

  field(hole: number): LeakField {
    let f = this.fields.get(hole)
    if (!f) {
      const n = this.net.nodes.length, size = Math.ceil((n * n) / 8)
      f = leakField(this.net, this.city.leaks.subarray(hole * size, (hole + 1) * size))
      this.fields.set(hole, f)
    }
    return f
  }
  hears(hole: number, gauges: number[] | 'all') {
    return gauges === 'all' ? everywhere(this.field(hole)) : coverage(this.field(hole), gauges)
  }
  /** The best next gauge, twelve times over. */
  plan(hole: number) {
    let p = this.plans.get(hole)
    if (!p) this.plans.set(hole, (p = placeGauges(this.field(hole), 12)))
    return p
  }
}
export { HOLES }
