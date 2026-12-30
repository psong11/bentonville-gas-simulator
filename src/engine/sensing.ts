import type { Network } from './types.ts'

/** A pressure change smaller than this is lost in ordinary demand swings. */
export const FLOOR_PSI = 0.5
/** Hole sizes solved ahead of time, inches. */
export const HOLES = [0.25, 0.5, 1, 2, 4] as const

export interface LeakField {
  n: number
  /** Bit i*n + j is set when a gauge at j would notice a leak at i. */
  sees: Uint8Array
  /** Metres of main each leak site stands for. */
  weight: Float64Array
  total: number
}

export const heard = (f: LeakField, leak: number, gauge: number) => {
  const k = leak * f.n + gauge
  return (f.sees[k >> 3] >> (k & 7)) & 1
}

export function leakField(net: Network, sees: Uint8Array): LeakField {
  const weight = siteWeights(net)
  return { n: net.nodes.length, sees, weight, total: weight.reduce((a, b) => a + b, 0) }
}

/** What a gauge at every single junction would catch: the ceiling for any plan. */
export function everywhere(f: LeakField): { share: number; seen: Uint8Array } {
  return coverage(f, Array.from({ length: f.n }, (_, i) => i))
}

/** Each junction stands for half the length of every main that meets it. */
export function siteWeights(net: Network): Float64Array {
  const w = new Float64Array(net.nodes.length)
  for (const p of net.pipes) {
    w[p.a] += p.length / 2
    w[p.b] += p.length / 2
  }
  for (const g of net.gates) w[g.node] = 0
  return w
}

export function coverage(f: LeakField, gauges: readonly number[]): { share: number; seen: Uint8Array } {
  const seen = new Uint8Array(f.n)
  let got = 0
  for (let i = 0; i < f.n; i++) {
    for (const j of gauges) {
      if (heard(f, i, j)) {
        seen[i] = 1
        got += f.weight[i]
        break
      }
    }
  }
  return { share: f.total ? got / f.total : 0, seen }
}

/**
 * Greedy placement: each new gauge goes wherever it catches the most mains not
 * already covered. Coverage has diminishing returns, which guarantees greedy
 * lands within 1 − 1/e (63%) of the best possible, and usually far closer.
 */
export function placeGauges(f: LeakField, count: number, start: readonly number[] = []): { nodes: number[]; curve: number[] } {
  const { n, weight, total } = f
  const left = Float64Array.from(weight)
  const nodes: number[] = []
  const curve: number[] = []
  let got = 0
  const take = (j: number) => {
    for (let i = 0; i < n; i++)
      if (left[i] > 0 && heard(f, i, j)) {
        got += left[i]
        left[i] = 0
      }
  }
  start.forEach(take)
  for (let k = 0; k < count; k++) {
    const gain = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      const w = left[i]
      if (w <= 0) continue
      for (let j = 0; j < n; j++) if (heard(f, i, j)) gain[j] += w
    }
    let best = -1
    for (let j = 0; j < n; j++) if (best < 0 || gain[j] > gain[best]) best = j
    if (best < 0 || gain[best] <= 0) break
    nodes.push(best)
    take(best)
    curve.push(got / total)
  }
  return { nodes, curve }
}
