import { SparseLDL } from './sparse.ts'
import type { Leak, Network, State } from './types.ts'

export const P_ATM = 101_325
const T_GAS = 283.15 // buried pipe, ~50 °F
const T_STD = 288.15
const R_GAS = 8.314462 / 0.01738 // specific gravity 0.60
export const RHO_STD = P_ATM / (R_GAS * T_STD)
const MU = 1.07e-5
const GAMMA = 1.31
const Z = 0.99
const ZRT = Z * R_GAS * T_GAS
const DISCHARGE = 0.8

export const PSI = 6894.757
export const psig = (pAbs: number) => (pAbs - P_ATM) / PSI
export const fromPsig = (g: number) => g * PSI + P_ATM

/** Gates regulate to 60 psig, a common ceiling for distribution mains. */
export const GATE_PSIG = 60
/** Above this, every appliance gets all the gas it asks for. */
export const FULL_SERVICE_PSIG = 15
/** Below this, regulators at the house can't hold and pilots go out. */
export const LOST_SERVICE_PSIG = 5

const P_FULL = fromPsig(FULL_SERVICE_PSIG)
const P_LOST = fromPsig(LOST_SERVICE_PSIG)

const ROUGHNESS = { steel: 4.6e-5, pe: 1.5e-6 } as const

/** Share of asked-for demand a junction can deliver at pressure p, and its slope. */
export function service(p: number): [number, number] {
  if (p >= P_FULL) return [1, 0]
  if (p <= P_LOST) return [0, 0]
  const w = P_FULL - P_LOST
  const t = (p - P_LOST) / w
  return [t * t * (3 - 2 * t), (6 * t * (1 - t)) / w]
}

const CRIT = Math.pow(2 / (GAMMA + 1), GAMMA / (GAMMA - 1))
const CHOKED = Math.sqrt(GAMMA / (R_GAS * T_GAS)) * Math.pow(2 / (GAMMA + 1), (GAMMA + 1) / (2 * (GAMMA - 1)))

/** Gas through a round hole of diameter `hole`, std m³/s. Above ~12 psig the jet is sonic and scales with pressure. */
export function orifice(p: number, hole: number): number {
  if (p <= P_ATM) return 0
  const area = (Math.PI * hole * hole) / 4
  const ratio = P_ATM / p
  if (ratio <= CRIT) return (DISCHARGE * area * p * CHOKED) / RHO_STD
  const term = Math.pow(ratio, 2 / GAMMA) - Math.pow(ratio, (GAMMA + 1) / GAMMA)
  return (DISCHARGE * area * p * Math.sqrt(((2 * GAMMA) / ((GAMMA - 1) * R_GAS * T_GAS)) * Math.max(term, 0))) / RHO_STD
}

/** Laminar flow ends here… */
const RE_LAM = 2000
/** …and turbulence is fully established here. */
const RE_TURB = 4000
const TAU_LAM = 64 * RE_LAM

/**
 * Colebrook's equation needs iteration to get friction from flow, but it is
 * explicit the other way round. With τ = f·Re² (known from the pressure drop
 * alone), flow comes straight out:  Re = −2√τ · log₁₀(ε/3.7 + 2.51/√τ).
 */
const colebrook = (tau: number, relRough: number) => {
  const r = Math.sqrt(tau)
  return -2 * r * Math.log10(relRough / 3.7 + 2.51 / r)
}

export interface SolveInput {
  /** Asked-for demand per node, std m³/s. */
  demand: Float64Array
  /** Outlet pressure per gate, Pa absolute; null means the gate is shut. */
  gates: (number | null)[]
  leaks?: Leak[]
  /** Pipes with their valves shut. */
  closed?: ReadonlySet<number>
  /** Warm start. */
  from?: State
  /** Seconds since `from`. Set it to march the stored gas forward; leave it out for steady state. */
  dt?: number
}

/**
 * Steady and slow-transient flow in a gas network.
 *
 * Per pipe, isothermal compressible flow:  P₁² − P₂² = K·f(Q)·Q·|Q|
 * Per junction, mass balance:              Σ in − Σ out = demand + leaks + d(stored gas)/dt
 *
 * In terms of π = P², flow rises with π₁ − π₂ and outflow rises with π, so the
 * whole network is the gradient of one convex function. The solver walks
 * downhill on it with Newton steps and a line search, which means it can't
 * cycle and there is only one answer to find, even when thousands of homes are
 * dropping out of service.
 */
export class GasSolver {
  readonly net: Network
  readonly n: number
  readonly m: number
  private readonly ldl: SparseLDL
  /** τ per unit of ΔP². */
  private readonly tauOf: Float64Array
  /** Flow per unit of Reynolds number, std m³/s. */
  private readonly qOf: Float64Array
  private readonly rough: Float64Array
  /** τ at which each pipe becomes fully turbulent, and the slope of the bridge up to it. */
  private readonly tauTurb: Float64Array
  /** Std m³ of gas stored around each node per Pa. */
  private readonly store: Float64Array

  constructor(net: Network) {
    this.net = net
    this.n = net.nodes.length
    this.m = net.pipes.length
    this.ldl = new SparseLDL(this.n, net.pipes.map((p) => [p.a, p.b] as const))
    this.tauOf = new Float64Array(this.m)
    this.qOf = new Float64Array(this.m)
    this.rough = new Float64Array(this.m)
    this.tauTurb = new Float64Array(this.m)
    this.store = new Float64Array(this.n)
    net.pipes.forEach((p, e) => {
      const area = (Math.PI * p.d * p.d) / 4
      const k = (p.length / p.d) * (RHO_STD / area) ** 2 * ZRT
      const rePerQ = (4 * RHO_STD) / (Math.PI * p.d * MU)
      this.tauOf[e] = rePerQ ** 2 / k
      this.qOf[e] = 1 / rePerQ
      this.rough[e] = ROUGHNESS[p.material] / p.d
      let lo = TAU_LAM, hi = 1e7
      for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2
        if (colebrook(mid, this.rough[e]) < RE_TURB) lo = mid
        else hi = mid
      }
      this.tauTurb[e] = hi
      const s = (area * p.length * T_STD) / (P_ATM * T_GAS) / 2
      this.store[p.a] += s
      this.store[p.b] += s
    })
  }

  /** Flow through pipe e for a given drop in P², std m³/s. */
  private flow(e: number, drop: number): number {
    const tau = Math.abs(drop) * this.tauOf[e]
    const tt = this.tauTurb[e]
    const re = tau <= TAU_LAM ? tau / 64 : tau >= tt ? colebrook(tau, this.rough[e]) : RE_LAM + ((RE_TURB - RE_LAM) * (tau - TAU_LAM)) / (tt - TAU_LAM)
    return Math.sign(drop) * re * this.qOf[e]
  }

  /** d(flow)/d(ΔP²). */
  private conductance(e: number, drop: number): number {
    const tau = Math.abs(drop) * this.tauOf[e]
    const tt = this.tauTurb[e]
    let slope: number
    if (tau <= TAU_LAM) slope = 1 / 64
    else if (tau < tt) slope = (RE_TURB - RE_LAM) / (tt - TAU_LAM)
    else {
      const r = Math.sqrt(tau)
      const arg = this.rough[e] / 3.7 + 2.51 / r
      slope = (-Math.log10(arg) + 2.51 / (r * arg * Math.LN10)) / r
    }
    return slope * this.qOf[e] * this.tauOf[e]
  }

  solve(input: SolveInput): State {
    const { n, m, net, ldl, store } = this
    const { demand, gates, leaks = [], closed, from, dt } = input
    const prevP = dt ? from!.p : undefined
    const top = Math.max(P_ATM * 1.1, ...gates.map((g) => g ?? 0))
    const pi = from ? Float64Array.from(from.p, (v) => v * v) : new Float64Array(n).fill((0.97 * top) ** 2)
    const held = new Uint8Array(n)
    net.gates.forEach((g, i) => {
      const p = gates[i]
      if (p == null) return
      held[g.node] = 1
      pi[g.node] = p * p
    })
    const open = new Uint8Array(m).fill(1)
    closed?.forEach((e) => (open[e] = 0))
    const leakAt = new Map<number, number[]>()
    leaks.forEach((l, i) => leakAt.set(l.node, [...(leakAt.get(l.node) ?? []), i]))
    const leaky = [...leakAt.keys()]
    const press = (v: number) => Math.sqrt(Math.max(v, 1e6))

    /** Everything leaving junction i at pressure p, except through pipes. */
    const outflow = (i: number, p: number) => {
      let out = demand[i] === 0 ? 0 : demand[i] * service(p)[0]
      if (leaky.length) for (const j of leakAt.get(i) ?? []) out += orifice(p, leaks[j].hole)
      if (prevP) out += (store[i] * (p - prevP[i])) / dt!
      return out
    }
    const outSlope = (i: number, p: number) => {
      let s = demand[i] === 0 ? 0 : demand[i] * service(p)[1]
      if (leaky.length) for (const j of leakAt.get(i) ?? []) s += (orifice(p + 20, leaks[j].hole) - orifice(p, leaks[j].hole)) / 20
      if (prevP) s += store[i] / dt!
      return s / (2 * p)
    }

    const q = new Float64Array(m)
    /** Net shortfall at each junction: outflow minus what the pipes bring. Zero everywhere at the answer. */
    const short = new Float64Array(n)
    const rhs = new Float64Array(n)
    const dir = new Float64Array(n)
    const trial = new Float64Array(n)
    const evaluate = (v: Float64Array) => {
      short.fill(0)
      for (let e = 0; e < m; e++) {
        if (!open[e]) continue
        const { a, b } = net.pipes[e]
        const f = this.flow(e, v[a] - v[b])
        q[e] = f
        short[a] += f
        short[b] -= f
      }
      let worst = 0
      for (let i = 0; i < n; i++) {
        if (held[i]) continue
        short[i] += outflow(i, press(v[i]))
        worst = Math.max(worst, Math.abs(short[i]))
      }
      return worst
    }
    const along = () => {
      let s = 0
      for (let i = 0; i < n; i++) if (!held[i]) s += short[i] * dir[i]
      return s
    }

    let asked = 0
    for (let i = 0; i < n; i++) asked += demand[i]
    const tol = 1e-9 * Math.max(1, asked)
    let residual = evaluate(pi)
    let iterations = 0
    for (; iterations < 100 && residual > tol; iterations++) {
      ldl.ax.fill(0)
      for (let i = 0; i < n; i++) {
        // The tiny constant keeps cut-off islands with no demand solvable.
        ldl.ax[ldl.diag[i]] = held[i] ? 1 : outSlope(i, press(pi[i])) + 1e-16
        rhs[i] = held[i] ? 0 : -short[i]
      }
      for (let e = 0; e < m; e++) {
        if (!open[e]) continue
        const { a, b } = net.pipes[e]
        // From a cold start every drop is zero, so begin as if gas were already moving.
        const c = this.conductance(e, iterations === 0 && !from ? 2e5 * net.pipes[e].length * 100 : pi[a] - pi[b])
        if (!held[a]) ldl.ax[ldl.diag[a]] += c
        if (!held[b]) ldl.ax[ldl.diag[b]] += c
        if (!held[a] && !held[b]) ldl.ax[ldl.off[e]] -= c
      }
      ldl.factor()
      ldl.solve(rhs, dir)

      // Line search: find where the downhill slope along `dir` runs out.
      const slope0 = along()
      const probe = (t: number) => {
        for (let i = 0; i < n; i++) trial[i] = held[i] ? pi[i] : pi[i] + t * dir[i]
        residual = evaluate(trial)
        return along()
      }
      let lo = 0, sLo = slope0, hi = 1, sHi = probe(1), t = 1
      for (let k = 0; k < 12 && sHi < 0 && Math.abs(sHi) > 0.2 * Math.abs(slope0); k++) {
        lo = hi; sLo = sHi
        t = hi = hi * 2
        sHi = probe(hi)
      }
      if (sHi > 0.2 * Math.abs(slope0)) {
        for (let k = 0; k < 25; k++) {
          // Regula falsi, nudged off the ends so it always makes progress.
          const w = Math.min(0.9, Math.max(0.1, -sLo / (sHi - sLo)))
          t = lo + w * (hi - lo)
          const s = probe(t)
          if (Math.abs(s) <= 0.2 * Math.abs(slope0)) break
          if (s < 0) { lo = t; sLo = s } else { hi = t; sHi = s }
        }
      }
      pi.set(trial)
    }

    const p = Float64Array.from(pi, press)
    const served = Float64Array.from(demand, (d, i) => d * service(p[i])[0])
    const leak = Float64Array.from(leaks, (l) => orifice(p[l.node], l.hole))
    const gate = Float64Array.from(net.gates, (g, i) => (gates[i] == null ? 0 : demand[g.node] + short[g.node]))
    return { p, q, served, asked: demand, leak, gate, iterations, residual, converged: residual <= tol }
  }
}

/** Splits pipe `e` at fraction `t`, returning the new network and the index of the junction created there. */
export function splitPipe(net: Network, e: number, t: number): { net: Network; node: number; tail: number } {
  const pipe = net.pipes[e]
  t = Math.min(0.98, Math.max(0.02, t))
  const pts = pipe.path
  const seg: number[] = []
  let total = 0
  for (let i = 2; i < pts.length; i += 2) {
    const l = Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1])
    seg.push(l)
    total += l
  }
  let left = t * total
  let k = 0
  while (k < seg.length - 1 && left > seg[k]) left -= seg[k++]
  const f = seg[k] ? left / seg[k] : 0
  const x = pts[2 * k] + f * (pts[2 * k + 2] - pts[2 * k])
  const z = pts[2 * k + 1] + f * (pts[2 * k + 3] - pts[2 * k + 1])
  const node = net.nodes.length
  const head = { ...pipe, b: node, length: pipe.length * t, path: [...pts.slice(0, 2 * k + 2), x, z] }
  const tail = { ...pipe, a: node, length: pipe.length * (1 - t), path: [x, z, ...pts.slice(2 * k + 2)] }
  const pipes = net.pipes.slice()
  pipes[e] = head
  pipes.push(tail)
  return {
    net: {
      nodes: [...net.nodes, { x, z, street: pipe.street, meters: 0, base: 0, heatHome: 0, heatLarge: 0 }],
      pipes,
      gates: net.gates,
    },
    node,
    tail: pipes.length - 1,
  }
}
