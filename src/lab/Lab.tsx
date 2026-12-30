import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { stage } from '../App.tsx'
import { Ask } from '../ask/Ask.tsx'
import { Choice, Gates, Slider } from '../controls.tsx'
import { psig } from '../engine/gas.ts'
import { clock, deg, fmt, HOLE_NAMES, pct, street } from '../format.ts'
import { css, RAMPS } from '../scene/lenses.ts'
import { HOLES, M3H } from '../sim.ts'
import { type App, type Lens, reset, set, toHash, useApp } from '../store.ts'
import { About } from '../story/Story.tsx'
import { toggleGauge } from '../story/chapters.ts'
import { Day } from './Day.tsx'
import { Profile } from './Profile.tsx'

const LENSES: { v: Lens; name: string }[] = [{ v: 'pressure', name: 'Pressure' }, { v: 'flow', name: 'Flow' }, { v: 'cut', name: 'If shut' }, { v: 'hear', name: 'Gauges' }]
const KEYS: Record<Lens, [string, string]> = {
  pressure: ['0 psi', '60 psi'],
  flow: ['trickle', 'busiest'],
  cut: ['nobody loses gas', 'thousands do'],
  hear: ['leak unseen', 'leak seen'],
}
const HOME = { x: -500, z: 900, dist: 25_500, az: -6, tilt: 52 }

export function flyToMain(s: App, e: number, dist = 4200) {
  const p = s.city.net.pipes[e].path, k = 2 * Math.floor(p.length / 4)
  stage?.rig.fly({ x: p[k], z: p[k + 1], dist: Math.min(stage.rig.goal.dist, dist) }, 1)
}

const SCENES: { name: string; set: Partial<App> }[] = [
  { name: 'December morning', set: { tempF: 38, hour: 8 } },
  { name: 'Design morning, 0°F', set: { tempF: 0, hour: 7 } },
  { name: 'February 2021 cold, −20°F', set: { tempF: -20, hour: 7 } },
  { name: '0°F with the South gate down', set: { tempF: 0, hour: 7, gates: [false, true, true] } },
  { name: 'Airport Boulevard main shut', set: { tempF: 0, hour: 7, shut: [1078] } },
]

export function Lab() {
  const [ask, setAsk] = useState(false)
  const [about, setAbout] = useState(false)
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null)
  const lens = useApp((s) => s.lens)

  useEffect(() => {
    const st = stage!
    document.documentElement.classList.add('lab')
    document.documentElement.dataset.ground = 'night'
    st.free = st.picking = true
    st.plume.on = false
    st.peel(true, [0, 0], useApp.getState().chapter === 0)
    st.rig.fly(HOME, 1.4)
    const fit = () => { st.rig.inset = innerWidth > 980 ? [0, 0.25] : [0, 0] }
    fit()
    addEventListener('resize', fit)
    st.onHover = (p, at) => {
      const s = useApp.getState()
      const e = p && p.pipe < s.city.net.pipes.length ? p.pipe : p && s.strike ? s.strike.pipe : null
      if (e !== s.hover) set({ hover: e })
      setTip(e === null ? null : at)
    }
    st.onClick = (p) => {
      const s = useApp.getState()
      if (!p) return set({ selected: null })
      if (s.lens === 'hear') return toggleGauge(s, Math.min(p.node, s.city.net.nodes.length - 1), 12)
      set({ selected: p.pipe < s.city.net.pipes.length ? p.pipe : (s.strike?.pipe ?? null) })
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') set({ selected: null }) }
    addEventListener('keydown', key)
    let wait = 0
    const un = useApp.subscribe((s) => {
      clearTimeout(wait)
      wait = window.setTimeout(() => { if (s.mode === 'lab') history.replaceState(null, '', toHash(s)) }, 250)
    })
    return () => {
      clearTimeout(wait)
      un()
      removeEventListener('resize', fit)
      removeEventListener('keydown', key)
      st.onHover = st.onClick = () => {}
      set({ hover: null })
      document.documentElement.classList.remove('lab')
    }
  }, [])

  const leave = () => { history.pushState(null, '', location.pathname); set({ mode: 'story' }); scrollTo(0, 0) }

  return (
    <div className="lab-ui">
      <header>
        <button className="mark" onClick={leave} title="Back to the story">Odorless</button>
        <Choice label="What the colors show" value={lens} options={LENSES} onChange={(v) => set({ lens: v, showPlan: false })} />
        <div className="legend"><span>{KEYS[lens][0]}</span><i style={{ background: css(RAMPS[lens]) }} /><span>{KEYS[lens][1]}</span></div>
        <nav>
          <Share />
          <button className="btn quiet" onClick={() => setAbout(!about)} aria-expanded={about}>About</button>
          <button className="btn" onClick={() => setAsk(!ask)} aria-expanded={ask}>Ask</button>
        </nav>
      </header>
      <Morning />
      <aside className="right">
        {ask ? <Ask close={() => setAsk(false)} /> : about ? <div className="panel"><Close onClick={() => setAbout(false)} /><h2>What's real here</h2><About /></div> : <Side />}
      </aside>
      <footer><Profile /><Day /></footer>
      {tip && <Tip at={tip} />}
    </div>
  )
}

const Close = ({ onClick }: { onClick: () => void }) => <button className="close" aria-label="Close" onClick={onClick}>×</button>

function Share() {
  const [done, setDone] = useState(false)
  return (
    <button className="btn quiet" onClick={async () => {
      history.replaceState(null, '', toHash(useApp.getState()))
      try { await navigator.clipboard.writeText(location.href); setDone(true); setTimeout(() => setDone(false), 1800) } catch { prompt('Copy this link', location.href) }
    }}>{done ? 'Copied' : 'Copy link'}</button>
  )
}

function Tip({ at }: { at: { x: number; y: number } }) {
  const s = useApp()
  if (s.hover === null) return null
  const p = s.city.net.pipes[s.hover]
  const { state } = s.result
  const lo = psig(Math.min(state.p[p.a], state.p[p.b]))
  const say = s.shut.includes(s.hover) ? 'shut' : s.lens === 'pressure' || s.lens === 'hear' ? `${Math.max(0, lo).toFixed(1)} psi` : s.lens === 'flow' ? `${fmt(Math.abs(state.q[s.hover]) * M3H)} m³/h` : s.city.cuts[s.hover] ? `${fmt(s.city.cuts[s.hover])} lose gas if shut` : 'nobody loses gas if shut'
  return <div className="tip" style={{ transform: `translate(${Math.min(at.x + 14, innerWidth - 230)}px, ${at.y + 16}px)` }}><b>{say}</b><span>{street(p.street)}, {p.nominal}″</span></div>
}

// -------------------------------------------------------------- the morning --
function Morning() {
  const s = useApp()
  const { out, strike } = s.result
  const short = out.out + out.weak
  const { pipes, gates } = s.city.net
  const cutOff = !s.gates.includes(true)
  return (
    <aside className="left panel">
      <div className="say" aria-live="polite">
        <h2>{cutOff ? 'The city has no gas' : out.out ? `${fmt(out.out)} without gas` : out.weak ? `${fmt(out.weak)} running short` : 'Everyone has gas'}</h2>
        <p>
          {short > 0 && !cutOff && out.out > 0 && out.weak > 0 && <>{fmt(out.weak)} more are running short. </>}
          {!cutOff && <>Lowest pressure is {Math.max(0, out.minPsig).toFixed(0)} psi, near {street(s.result.net.nodes[out.minNode].street.split(' & ')[0])}.</>}
          {strike && <> The hole is losing {fmt(strike.loss)} m³/h, {pct(strike.loss / M3H / Math.max(1e-6, out.asked))} of what the city wants.</>}
        </p>
      </div>
      <Slider label={`Outside at ${clock(s.hour)}`} value={s.tempF} min={-25} max={70} show={deg(s.tempF)} onChange={(v) => set({ tempF: v })} />
      <Gates names={gates.map((g) => g.name)} on={s.gates} onChange={(g) => set({ gates: g })} />
      {(s.strike || s.shut.length > 0) && (
        <ul className="broken">
          {s.strike && !s.shut.includes(s.strike.pipe) && <li><button onClick={() => { set({ selected: s.strike!.pipe }); flyToMain(s, s.strike!.pipe) }}><i className="hit" />{street(pipes[s.strike.pipe].street)}, {s.strike.hole}″ hole</button><button className="undo" onClick={() => set({ strike: null })}>Repair</button></li>}
          {s.shut.map((e) => <li key={e}><button onClick={() => { set({ selected: e }); flyToMain(s, e) }}><i className="off" />{street(pipes[e].street)}, shut</button><button className="undo" onClick={() => set({ shut: s.shut.filter((x) => x !== e) })}>Open</button></li>)}
        </ul>
      )}
      <Menu label="Start from">
        {SCENES.map((c) => <button key={c.name} onClick={() => { reset({ lens: s.lens === 'hear' ? 'pressure' : s.lens, ...c.set }); if (c.set.shut) flyToMain(s, c.set.shut[0], 9000); else stage?.rig.fly(HOME, 1.2) }}>{c.name}</button>)}
      </Menu>
    </aside>
  )
}

function Menu({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null)
  return <details className="menu" ref={ref} onClick={(e) => { if ((e.target as HTMLElement).tagName === 'BUTTON') ref.current!.open = false }}><summary>{label}</summary><div>{children}</div></details>
}

// ----------------------------------------------------------- the right side --
function Side() {
  const lens = useApp((s) => s.lens), selected = useApp((s) => s.selected)
  if (lens === 'hear') return <GaugePanel />
  if (selected !== null) return <Main e={selected} />
  return <Find />
}

function Find() {
  const s = useApp()
  const { pipes } = s.city.net
  const [q, setQ] = useState('')
  const rows = useMemo(() => {
    const best = new Map<string, number>()
    pipes.forEach((p, e) => { const b = best.get(p.street); if (b === undefined || s.city.cuts[e] > s.city.cuts[b]) best.set(p.street, e) })
    const all = [...best.values()].sort((a, b) => s.city.cuts[b] - s.city.cuts[a])
    const find = q.trim().toLowerCase()
    return (find ? all.filter((e) => pipes[e].street.toLowerCase().includes(find)) : all).slice(0, 7)
  }, [pipes, s.city.cuts, q])
  const top = Math.max(...s.city.cuts)
  return (
    <div className="panel">
      <h2>Pick a main</h2>
      <p>Click any pipe on the map, or find a street.</p>
      <input className="find" type="search" placeholder="Street name" aria-label="Street name" value={q} onChange={(e) => setQ(e.target.value)} />
      <ol className="worst">
        {rows.map((e) => <li key={e}><button onMouseEnter={() => set({ hover: e })} onMouseLeave={() => set({ hover: null })} onClick={() => { set({ selected: e, hover: null }); flyToMain(s, e, 7000) }}><span>{street(pipes[e].street)}</span><i><u style={{ width: `${(s.city.cuts[e] / top) * 100}%` }} /></i><b>{fmt(s.city.cuts[e])}</b></button></li>)}
      </ol>
      {rows.length === 0 ? <p>No main runs under a street by that name.</p> : <p className="note">Customers who lose gas or run short if that street's most important main is shut at 0°F.</p>}
    </div>
  )
}

function Main({ e }: { e: number }) {
  const s = useApp()
  const p = s.city.net.pipes[e]
  const { state } = s.result
  const hit = s.strike?.pipe === e, shut = s.shut.includes(e)
  const flow = Math.abs(state.q[e]) * M3H
  const a = Math.max(0, psig(state.p[p.a])), b = Math.max(0, psig(state.p[p.b]))
  const speed = (Math.abs(state.q[e]) * 101_325) / ((state.p[p.a] + state.p[p.b]) / 2) / ((Math.PI * p.d * p.d) / 4)
  const risks = [
    p.material === 'steel' && p.year < 1971 && `Steel from ${p.year}, before federal pipe safety rules`,
    p.flood && `Crosses a ${p.flood === '100yr' ? '100' : '500'}-year flood zone`,
    p.adt > 15_000 && `Under ${fmt(p.adt)} vehicles a day`,
  ].filter(Boolean)
  return (
    <div className="panel">
      <Close onClick={() => set({ selected: null })} />
      <h2>{street(p.street)}</h2>
      <p>{p.nominal}-inch {p.material === 'pe' ? 'plastic' : 'steel'} main, about {p.year}, {fmt(p.length)} m long.</p>
      <dl>
        <div><dt>Pressure</dt><dd>{shut ? 'shut' : Math.abs(a - b) < 0.1 ? `${a.toFixed(1)} psi` : `${Math.max(a, b).toFixed(1)} to ${Math.min(a, b).toFixed(1)} psi`}</dd></div>
        <div><dt>Flow</dt><dd>{shut ? '0' : fmt(flow)} m³/h</dd></div>
        <div><dt>Gas speed</dt><dd>{shut ? '0' : speed.toFixed(1)} m/s</dd></div>
        <div><dt>If shut at 0°F</dt><dd>{s.city.cuts[e] ? `${fmt(s.city.cuts[e])} lose gas` : 'nobody notices'}</dd></div>
      </dl>
      {risks.length > 0 && <ul className="risks">{risks.map((r) => <li key={String(r)}>{r}</li>)}</ul>}
      {hit && !shut && <Slider label="Hole" value={s.strike!.hole} min={0.25} max={Math.min(6, p.nominal)} step={0.25} show={`${s.strike!.hole}″`} onChange={(hole) => set({ strike: { ...s.strike!, hole } })} />}
      <div className="row">
        {hit ? <button className="btn quiet" onClick={() => set({ strike: null })}>Repair it</button> : <button className="btn go2" disabled={shut} onClick={() => set({ strike: { pipe: e, t: 0.5, hole: Math.min(2, p.nominal) } })}>Hit it</button>}
        <button className="btn quiet" onClick={() => set({ shut: shut ? s.shut.filter((x) => x !== e) : [...s.shut, e] })}>{shut ? 'Open the valves' : hit ? 'Shut the valves' : 'Shut it'}</button>
      </div>
      {hit && !shut && <p className="note">Shutting the valves stops the leak, and cuts off anyone who depends on this main.</p>}
    </div>
  )
}

function GaugePanel() {
  const s = useApp()
  const plan = s.sim.plan(s.hole)
  const mine = s.sim.hears(s.hole, s.gauges).share, all = s.sim.hears(s.hole, 'all').share
  const n = s.gauges.length
  const W = 276, H = 120, x = (k: number) => (k / 12) * W, y = (v: number) => H - v * H
  return (
    <div className="panel">
      <h2>Place gauges</h2>
      <p>Click the map to add one, click it again to lift it. Up to 12.</p>
      <Choice label="Hole size to look for" value={s.hole} options={HOLE_NAMES.map((name, v) => ({ v, name }))} onChange={(hole) => set({ hole })} />
      <p className="verdict" aria-live="polite">{n ? <>{n === 1 ? 'Your gauge sees' : `Your ${n} gauges see`} a {HOLE_NAMES[s.hole]} leak on <b>{pct(mine)}</b> of the network.</> : 'No gauges yet.'}</p>
      <svg className="curve" viewBox={`-40 -10 ${W + 52} ${H + 34}`} role="img" aria-label={`Share of mains covered by the best plan: ${plan.curve.map((v, i) => `${i + 1} gauges ${pct(v)}`).join(', ')}`}>
        {[0, 0.5, 1].map((v) => <g key={v}><line x1={0} x2={W} y1={y(v)} y2={y(v)} className="grid" /><text x={-6} y={y(v) + 4} textAnchor="end">{pct(v)}</text></g>)}
        <line x1={0} x2={W} y1={y(all)} y2={y(all)} className="ceiling" />
        {plan.curve.length > 0 && <path d={`M0 ${H} ${plan.curve.map((v, i) => `L${x(i + 1)} ${y(v)}`).join(' ')}`} className="plan" />}
        {plan.curve.map((v, i) => <circle key={i} cx={x(i + 1)} cy={y(v)} r={8} fill="transparent"><title>{`${i + 1} well-placed: ${pct(v)}`}</title></circle>)}
        {n > 0 && <circle cx={x(n)} cy={y(mine)} r={6} className="mine" />}
        {[0, 4, 8, 12].map((k) => <text key={k} x={x(k)} y={H + 18} textAnchor="middle">{k}</text>)}
      </svg>
      <ul className="lines"><li><i className="k-plan" />Computer's plan</li><li><i className="k-all" />Gauge at all {fmt(s.sim.net.nodes.length)} junctions</li><li><i className="k-mine" />Yours</li></ul>
      <div className="row">
        <button className="btn" onClick={() => set({ gauges: plan.nodes.slice(0, Math.max(5, n)) })}>Use the computer's</button>
        <button className="btn quiet" disabled={!n} onClick={() => set({ gauges: [] })}>Clear</button>
      </div>
      <p className="note">Worked out for a 38°F morning with all gates open. A gauge sees a leak when its reading falls ½ psi or more. Holes: {HOLES[0]}″ to {HOLES[4]}″.</p>
    </div>
  )
}
