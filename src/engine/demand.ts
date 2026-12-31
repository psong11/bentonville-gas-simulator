import type { Conditions, Network, State } from './types.ts'

/**
 * Hour-of-day shape for gas use on a heating day, averaging 1.0.
 * Homes peak when people wake and when they come home; large buildings peak
 * once, hard, when they warm up before opening. Typical shapes, not metered data.
 */
const HOME = [0.8, 0.78, 0.78, 0.82, 0.95, 1.2, 1.42, 1.45, 1.25, 1.08, 0.98, 0.92, 0.88, 0.85, 0.84, 0.88, 0.98, 1.14, 1.22, 1.2, 1.12, 1.02, 0.92, 0.84]
const LARGE = [0.72, 0.72, 0.74, 0.82, 1.08, 1.42, 1.6, 1.52, 1.34, 1.18, 1.08, 1.02, 0.98, 0.95, 0.94, 0.94, 0.96, 0.98, 0.96, 0.9, 0.84, 0.78, 0.74, 0.72]
const norm = (a: number[]) => {
  const mean = a.reduce((s, v) => s + v, 0) / a.length
  return a.map((v) => v / mean)
}
const SHAPE = { home: norm(HOME), large: norm(LARGE) }

export function shape(kind: 'home' | 'large', hour: number): number {
  const h = ((hour % 24) + 24) % 24
  const i = Math.floor(h)
  const s = SHAPE[kind]
  return s[i] + (h - i) * (s[(i + 1) % 24] - s[i])
}

/** Asked-for demand per node, std m³/s. */
export function demandAt(net: Network, c: Conditions, out = new Float64Array(net.nodes.length)): Float64Array {
  const hdd = Math.max(0, 65 - c.tempF)
  const home = shape('home', c.hour)
  const large = shape('large', c.hour)
  net.nodes.forEach((n, i) => {
    out[i] = ((n.base + n.heatHome * hdd) * home + n.heatLarge * hdd * large) / 3600
  })
  return out
}

export interface Outcome {
  meters: number
  /** Customers whose junction has fallen below the pressure regulators need. */
  out: number
  /** Customers getting less gas than they ask for, but some. */
  weak: number
  minPsig: number
  minNode: number
  asked: number
  served: number
}

/** Below half service, count the customer as out. */
export function outcome(net: Network, s: State): Outcome {
  let meters = 0, out = 0, weak = 0, min = Infinity, minNode = 0, asked = 0, served = 0
  net.nodes.forEach((n, i) => {
    meters += n.meters
    asked += s.asked[i]
    served += s.served[i]
    if (n.meters > 0) {
      const frac = s.asked[i] > 0 ? s.served[i] / s.asked[i] : 1
      if (frac < 0.5) out += n.meters
      else if (frac < 0.999) weak += n.meters
      if (s.p[i] < min) {
        min = s.p[i]
        minNode = i
      }
    }
  })
  return { meters, out, weak, minPsig: (min - 101_325) / 6894.757, minNode, asked, served }
}
