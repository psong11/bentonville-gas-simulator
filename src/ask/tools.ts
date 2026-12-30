import { psig } from '../engine/gas.ts'
import { street } from '../format.ts'
import { flyToMain } from '../lab/Lab.tsx'
import { HOLES, M3H } from '../sim.ts'
import { type App, type Lens, reset, set, useApp } from '../store.ts'

type Input = Record<string, unknown>
class Bad extends Error {}

const num = (i: Input, k: string, lo: number, hi: number, whole = false) => {
  const v = i[k]
  if (typeof v !== 'number' || !Number.isFinite(v) || (whole && !Number.isInteger(v)) || v < lo || v > hi) throw new Bad(`${k} must be a ${whole ? 'whole ' : ''}number from ${lo} to ${hi}`)
  return v
}
const bool = (i: Input, k: string) => { if (typeof i[k] !== 'boolean') throw new Bad(`${k} must be true or false`); return i[k] }
const one = <T extends string>(i: Input, k: string, of: readonly T[]) => { if (!of.includes(i[k] as T)) throw new Bad(`${k} must be one of ${of.join(', ')}`); return i[k] as T }

const main = (s: App, e: number) => {
  const p = s.city.net.pipes[e]
  return { id: e, street: street(p.street), size_in: p.nominal, material: p.material === 'pe' ? 'plastic' : 'steel', year: p.year, flow_m3h: Math.round(Math.abs(s.result.state.q[e]) * M3H), low_end_psi: +psig(Math.min(s.result.state.p[p.a], s.result.state.p[p.b])).toFixed(1), customers_lost_if_shut_at_0F: s.city.cuts[e], flood_zone: p.flood, vehicles_per_day: p.adt || null }
}
const tally = (r: App['result']) => ({ customers: r.out.meters, without_gas: r.out.out, running_short: r.out.weak, lowest_psi: +Math.max(0, r.out.minPsig).toFixed(1), lowest_near: street(r.net.nodes[r.out.minNode].street), city_demand_m3h: Math.round(r.out.asked * M3H) })
const read = () => {
  const s = useApp.getState()
  return {
    temp_f: s.tempF, hour: s.hour, ...tally(s.result),
    gates: s.city.net.gates.map((g, i) => ({ name: g.name, open: s.gates[i], flow_m3h: Math.round(s.result.state.gate[i] * M3H) })),
    hole: s.strike && s.result.strike ? { main: main(s, s.strike.pipe), hole_inches: s.strike.hole, losing_m3h: Math.round(s.result.strike.loss), psi_at_hole: +s.result.strike.psig.toFixed(1) } : null,
    shut_mains: s.shut.map((e) => main(s, e)),
    selected_main: s.selected === null ? null : main(s, s.selected),
  }
}

const RUN: Record<string, (i: Input, s: App) => unknown> = {
  read_network: read,
  set_conditions: (i, s) => {
    const gate = (k: string, n: number) => (i[k] === undefined ? s.gates[n] : bool(i, k))
    set({
      tempF: i.temp_f === undefined ? s.tempF : num(i, 'temp_f', -25, 70),
      hour: i.hour === undefined ? s.hour : num(i, 'hour', 0, 23, true),
      gates: [gate('south_open', 0), gate('northeast_open', 1), gate('west_open', 2)],
    })
    return read()
  },
  compare_temperatures: (i, s) => {
    const t = i.temps_f
    if (!Array.isArray(t) || !t.length || t.length > 12 || !t.every((v) => typeof v === 'number' && v >= -40 && v <= 100)) throw new Bad('temps_f must be 1 to 12 numbers from -40 to 100')
    return (t as number[]).map((tempF) => ({ temp_f: tempF, ...tally(s.sim.run({ tempF, hour: s.hour, gates: s.gates, strike: s.strike, shut: s.shut })) }))
  },
  find_mains: (i, s) => {
    const sort = one(i, 'sort', ['customers_lost', 'oldest', 'flow', 'size'])
    if (i.street !== undefined && typeof i.street !== 'string') throw new Bad('street must be text')
    const limit = i.limit === undefined ? 5 : num(i, 'limit', 1, 10, true)
    const { pipes } = s.city.net, q = Math.abs, f = s.result.state.q
    const by = { customers_lost: (e: number) => -s.city.cuts[e], oldest: (e: number) => pipes[e].year, flow: (e: number) => -q(f[e]), size: (e: number) => -pipes[e].nominal }[sort]
    const want = (i.street as string | undefined)?.toLowerCase()
    const hits = pipes.map((_, e) => e).filter((e) => !want || pipes[e].street.toLowerCase().includes(want))
    return { matches: hits.length, mains: hits.sort((a, b) => by(a) - by(b)).slice(0, limit).map((e) => main(s, e)) }
  },
  hit_main: (i, s) => {
    const pipe = num(i, 'main_id', 0, s.city.net.pipes.length - 1, true)
    const hole = num(i, 'hole_inches', 0.25, Math.min(6, s.city.net.pipes[pipe].nominal))
    set({ strike: { pipe, t: 0.5, hole }, shut: s.shut.filter((e) => e !== pipe), selected: pipe, lens: 'pressure' })
    flyToMain(s, pipe, 6000)
    return read()
  },
  shut_main: (i, s) => {
    const pipe = num(i, 'main_id', 0, s.city.net.pipes.length - 1, true), rest = s.shut.filter((e) => e !== pipe)
    set({ shut: bool(i, 'shut') ? [...rest, pipe] : rest, selected: pipe, lens: 'pressure' })
    flyToMain(s, pipe, 12_000)
    return read()
  },
  place_gauges: (i, s) => {
    const n = num(i, 'count', 1, 12, true), hole = HOLES.indexOf(i.hole_inches as (typeof HOLES)[number])
    if (hole < 0) throw new Bad(`hole_inches must be one of ${HOLES.join(', ')}`)
    const plan = s.sim.plan(hole)
    set({ lens: 'hear', hole, gauges: plan.nodes.slice(0, n), allGauges: false, showPlan: false })
    return { share_of_mains_seen: plan.curve.slice(0, n), with_a_gauge_at_every_junction: s.sim.hears(hole, 'all').share, at: plan.nodes.slice(0, n).map((j) => street(s.city.net.nodes[j].street)), basis: '38°F, all gates open, half a psi change counts as seen' }
  },
  show: (i, s) => {
    const lens = one<Lens>(i, 'lens', ['pressure', 'flow', 'cut', 'hear'])
    const e = i.main_id === undefined ? null : num(i, 'main_id', 0, s.city.net.pipes.length - 1, true)
    set({ lens, selected: e })
    if (e !== null) flyToMain(s, e, 5000)
    return 'done'
  },
  start_over: () => { reset(); return read() },
}

export function runTool(name: string, input: unknown): { content: string; is_error?: boolean } {
  const fn = Object.hasOwn(RUN, name) ? RUN[name] : null
  if (!fn) return { content: `No tool called ${name}`, is_error: true }
  try {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Bad('Input must be an object')
    return { content: JSON.stringify(fn(input as Input, useApp.getState())) }
  } catch (e) {
    if (e instanceof Bad) return { content: e.message, is_error: true }
    throw e
  }
}
export const DOING: Record<string, string> = { read_network: 'Reading the network', set_conditions: 'Changing the conditions', compare_temperatures: 'Trying other temperatures', find_mains: 'Looking up mains', hit_main: 'Hitting a main', shut_main: 'Working the valves', place_gauges: 'Placing gauges', show: 'Moving the map', start_over: 'Starting over' }
