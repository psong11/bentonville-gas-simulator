import { create } from 'zustand'
import type { City } from './city.ts'
import { type Result, type Setup, Sim } from './sim.ts'

export type Lens = 'pressure' | 'flow' | 'cut' | 'hear'

export interface App extends Setup {
  city: City
  sim: Sim
  mode: 'story' | 'lab'
  chapter: number
  lens: Lens
  /** Index into HOLES, for the "leaks heard" lens. */
  hole: number
  gauges: number[]
  allGauges: boolean
  showPlan: boolean
  selected: number | null
  hover: number | null
  result: Result
  /** The same morning with nothing broken. */
  calm: Result
}

const PRISTINE: Setup = { tempF: 38, hour: 8, gates: [true, true, true], strike: null, shut: [] }
export const useApp = create<App>(() => ({}) as App)

const PHYSICS = ['tempF', 'hour', 'gates', 'strike', 'shut'] as const

export function boot(city: City, start: Partial<App> = {}) {
  const sim = new Sim(city)
  const setup = { ...PRISTINE, ...start }
  useApp.setState({
    city, sim, mode: 'story', chapter: 0, lens: 'pressure', hole: 2, gauges: [], allGauges: false, showPlan: false, selected: null, hover: null,
    ...setup, result: sim.run(setup), calm: sim.run({ ...PRISTINE, tempF: setup.tempF, hour: setup.hour }),
  })
}

/** Change anything; the network is solved again only when the physics changed. */
export function set(patch: Partial<App>) {
  const now = useApp.getState()
  const next = { ...now, ...patch }
  if (PHYSICS.some((k) => k in patch && patch[k] !== now[k])) {
    patch = { ...patch, result: now.sim.run(next) }
    if (next.tempF !== now.tempF || next.hour !== now.hour) patch.calm = now.sim.run({ ...PRISTINE, tempF: next.tempF, hour: next.hour })
  }
  useApp.setState(patch)
}
export const reset = (patch: Partial<App> = {}) => set({ ...PRISTINE, lens: 'pressure', gauges: [], allGauges: false, showPlan: false, selected: null, ...patch })

// ------------------------------------------------------------ share link --
export function toHash(s: App): string {
  const q = new URLSearchParams()
  q.set('t', String(s.tempF))
  q.set('h', String(s.hour))
  if (s.gates.includes(false)) q.set('g', s.gates.map((g) => (g ? 1 : 0)).join(''))
  if (s.lens !== 'pressure') q.set('l', s.lens)
  if (s.strike) q.set('x', [s.strike.pipe, s.strike.t.toFixed(3), s.strike.hole].join(','))
  if (s.shut.length) q.set('v', s.shut.join(','))
  if (s.gauges.length) q.set('m', s.gauges.join(','))
  if (s.lens === 'hear') q.set('o', String(s.hole))
  return `#lab?${q.toString().replaceAll('%2C', ',')}`
}

export function fromHash(hash: string, city: City): Partial<App> | null {
  if (!hash.startsWith('#lab')) return null
  const q = new URLSearchParams(hash.split('?')[1] ?? '')
  const num = (k: string, lo: number, hi: number, or: number) => {
    const v = Number(q.get(k) ?? NaN)
    return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or
  }
  const ids = (k: string, n: number) => (q.get(k) ?? '').split(',').filter(Boolean).map(Number).filter((v) => Number.isInteger(v) && v >= 0 && v < n)
  const g = q.get('g')
  const x = (q.get('x') ?? '').split(',').map(Number)
  const lens = q.get('l') as Lens
  return {
    mode: 'lab',
    tempF: num('t', -25, 70, 38),
    hour: Math.round(num('h', 0, 23, 8)),
    gates: g && /^[01]{3}$/.test(g) ? [...g].map((c) => c === '1') : [true, true, true],
    lens: ['pressure', 'flow', 'cut', 'hear'].includes(lens) ? lens : 'pressure',
    strike: x.length === 3 && x.every(Number.isFinite) && Number.isInteger(x[0]) && city.net.pipes[x[0]] ? { pipe: x[0], t: Math.min(0.98, Math.max(0.02, x[1])), hole: Math.min(6, city.net.pipes[x[0]].nominal, Math.max(0.25, x[2])) } : null,
    shut: ids('v', city.net.pipes.length).slice(0, 20),
    gauges: ids('m', city.net.nodes.length).slice(0, 12),
    hole: Math.round(num('o', 0, 4, 2)),
  }
}
