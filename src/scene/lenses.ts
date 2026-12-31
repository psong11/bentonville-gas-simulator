import { psig } from '../engine/gas.ts'
import type { App, Lens } from '../store.ts'
import type { Mains } from './mains.ts'
import type { Flag, Stage } from './stage.ts'
import { fmt } from '../format.ts'

/** Ember to flame-blue, crossing pale at the pressure where trouble starts to be possible. */
export const PRESSURE: [number, string][] = [[0, '#ff3b30'], [0.12, '#ff5a36'], [0.25, '#ff9447'], [0.5, '#ffe2b8'], [0.75, '#a4d3ff'], [1, '#3f9dff']]
const YELLOWS: [number, string][] = [[0, '#4b4a3c'], [0.35, '#8f8233'], [0.7, '#dcb800'], [1, '#ffe45c']]
const EMBERS: [number, string][] = [[0, '#3f4549'], [0.02, '#5b4a44'], [0.35, '#b8503a'], [0.7, '#ff6b3d'], [1, '#ffc09a']]
const HEARD: [number, string][] = [[0, '#4a5257'], [1, '#ffd100']]
export const RAMPS: Record<Lens, [number, string][]> = { pressure: PRESSURE, flow: YELLOWS, cut: EMBERS, hear: HEARD }
export const css = (r: [number, string][]) => `linear-gradient(90deg, ${r.map(([t, c]) => `${c} ${t * 100}%`).join(', ')})`

export const pressureShare = (g: number) => Math.min(1, Math.max(0, g / 60))
export function pressureColor(g: number): string {
  const t = pressureShare(g)
  let k = 0
  while (k < PRESSURE.length - 2 && t > PRESSURE[k + 1][0]) k++
  const [t0, a] = PRESSURE[k], [t1, b] = PRESSURE[k + 1]
  const u = (t - t0) / (t1 - t0)
  const ch = (c: string, i: number) => parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16)
  return `rgb(${[0, 1, 2].map((i) => Math.round(ch(a, i) + u * (ch(b, i) - ch(a, i)))).join(',')})`
}

let painted: Lens | null = null

export function paint(m: Mains, s: App) {
  if (painted !== s.lens) { m.setRamp(RAMPS[s.lens]); painted = s.lens }
  const { net, state } = s.result
  const speed = (e: number) => {
    const p = net.pipes[e]
    const mean = (state.p[p.a] + state.p[p.b]) / 2
    return ((state.q[e] * 101_325) / mean) / ((Math.PI * p.d * p.d) / 4)
  }
  if (s.lens === 'pressure') return m.setValues((e) => {
    const p = net.pipes[e]
    return [pressureShare(psig(state.p[p.a])), pressureShare(psig(state.p[p.b])), speed(e), s.shut.includes(e) ? 0 : 1]
  })
  if (s.lens === 'flow') return m.setValues((e) => {
    const v = Math.min(1, Math.sqrt(Math.abs(state.q[e]) / 1.6))
    return [v, v, speed(e), s.shut.includes(e) ? 0 : 0.35 + 0.65 * v]
  })
  if (s.lens === 'cut') return m.setValues((e) => {
    // A struck main is split in two; the new half inherits its parent's number.
    const n = s.city.cuts[e] ?? s.city.cuts[s.strike?.pipe ?? 0]
    const v = n ? 0.15 + 0.85 * Math.min(1, Math.log10(n) / 3.7) : 0
    return [v, v, 0, n ? 1 : 0.35]
  })
  const { seen } = s.sim.hears(s.hole, s.allGauges ? 'all' : s.showPlan ? s.sim.plan(s.hole).nodes.slice(0, Math.max(5, s.gauges.length)) : s.gauges)
  return m.setValues((e) => {
    const p = net.pipes[e]
    const a = seen[p.a] ?? seen[p.b] ?? 0, b = seen[p.b] ?? seen[p.a] ?? 0
    return [a, b, 0, a || b ? 1 : 0.55]
  })
}

export function flags(stage: Stage, s: App, extra: Flag[]) {
  const out: Flag[] = [...extra]
  const { net } = s.city
  const lab = s.mode === 'lab'
  if (lab || s.chapter >= 2) net.gates.forEach((g, i) => out.push({ id: `g${i}`, kind: 'gate', x: net.nodes[g.node].x, z: net.nodes[g.node].z, text: g.name, sub: s.gates[i] ? (lab || s.chapter === 3 ? `${fmt(s.result.state.gate[i] * 3600)} m³/h` : undefined) : 'shut' }))
  const { result } = s
  if (result.strike) out.push({ id: 'strike', kind: 'strike', x: result.strike.x, z: result.strike.z, text: `${fmt(result.strike.loss)} m³/h lost`, sub: `${result.strike.psig.toFixed(1)} psi here` })
  if (s.lens === 'pressure' && result.out.minPsig < 45 && (lab || s.chapter === 3)) {
    const n = result.net.nodes[result.out.minNode]
    out.push({ id: 'low', kind: 'low', x: n.x, z: n.z, text: `${Math.max(0, result.out.minPsig).toFixed(0)} psi`, sub: 'lowest' })
  }
  if (s.lens === 'hear' && !s.allGauges) {
    s.gauges.forEach((j, i) => out.push({ id: `m${i}`, kind: 'gauge', x: net.nodes[j].x, z: net.nodes[j].z, text: String(i + 1) }))
    if (s.showPlan) s.sim.plan(s.hole).nodes.slice(0, Math.max(5, s.gauges.length)).forEach((j, i) => out.push({ id: `i${i}`, kind: 'ideal', x: net.nodes[j].x, z: net.nodes[j].z, text: String(i + 1) }))
  }
  stage.setFlags(out)
}
