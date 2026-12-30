import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { stage } from '../App.tsx'
import { Choice, Gates, Slider } from '../controls.tsx'
import { deg, fmt, HOLE_NAMES, pct, street } from '../format.ts'
import { M3H } from '../sim.ts'
import { css, PRESSURE } from '../scene/lenses.ts'
import { type App, set, toHash, useApp } from '../store.ts'
import { CHAPTERS, toggleGauge, WALTON } from './chapters.ts'

const sum = (a: Iterable<number>) => { let t = 0; for (const v of a) t += v; return t }

export function openLab(patch: Partial<App> = {}) {
  set({ ...patch, mode: 'lab' })
  history.pushState(null, '', toHash(useApp.getState()))
  scrollTo(0, 0)
}

export function Story() {
  const chapter = useApp((s) => s.chapter)
  const root = useRef<HTMLElement>(null)

  useEffect(() => {
    const st = stage!
    st.free = false
    st.picking = false
    document.documentElement.classList.remove('lab')
    const cards = [...root.current!.querySelectorAll<HTMLElement>('section')]
    let now = -1
    const inset = () => { st.rig.inset = innerWidth > 860 ? [now === 0 ? 0 : 0.36, 0] : [0, now === 0 ? 0 : 0.42] }
    const look = () => {
      const mid = innerHeight * 0.55
      let i = cards.findIndex((c) => c.getBoundingClientRect().bottom > mid)
      if (i < 0) i = cards.length - 1
      if (i === now) return
      const first = now < 0
      now = i
      set({ chapter: i })
      CHAPTERS[i].enter(st, useApp.getState())
      inset()
      document.documentElement.dataset.ground = i < 2 ? 'day' : 'night'
      if (first) {
        // Open wide and settle in, once.
        const g = { ...st.rig.goal }
        if (i === 0 && !st.still) { st.rig.jump({ ...g, dist: g.dist * 1.9, az: g.az - 26, tilt: 34 }); st.rig.fly(g, 4) } else st.rig.jump()
      }
    }
    look()
    addEventListener('scroll', look, { passive: true })
    addEventListener('resize', inset)
    return () => { removeEventListener('scroll', look); removeEventListener('resize', inset) }
  }, [])

  // The gauge chapter listens to clicks on the map.
  useEffect(() => {
    const st = stage!
    st.picking = chapter === 6
    st.onHover = () => {}
    st.onClick = (p) => { if (p) toggleGauge(useApp.getState(), p.node, 5) }
    document.documentElement.classList.toggle('placing', chapter === 6)
    return () => document.documentElement.classList.remove('placing')
  }, [chapter])

  return (
    <main className="story" ref={root}>
      <section className="hero">
        <div>
          <h1>Odorless</h1>
          <p>On December 17, 2025, part of Bentonville, Arkansas emptied out because of a smell.</p>
          <p>There was no leak.</p>
        </div>
      </section>
      <Card title="The smell was the alarm">
        <p>Crews putting in a new gas line near J Street and Walton Boulevard added more odorant than usual. Walmart's Home Office and Bentonville High School cleared out while the utility checked. It found no leak.</p>
        <p>Natural gas has no smell. Utilities add one, and federal rules say you must be able to notice it at a fifth of the level that can burn.</p>
        <p>So why does a modern gas network depend on people's noses? To answer that, look under the street.</p>
        <p className="note">The haze is an illustration, not a model of where the odor went.</p>
      </Card>
      <Under />
      <Cold />
      <Hit />
      <Hear />
      <Place />
      <Cut />
      <Yours />
    </main>
  )
}

const Card = ({ title, children }: { title: string; children: ReactNode }) => (
  <section><div className="card"><h2>{title}</h2>{children}</div></section>
)

const PressureKey = () => (
  <div className="key"><i style={{ background: css(PRESSURE) }} /><span>0 psi</span><span>30</span><span>60</span></div>
)

function Under() {
  const net = useApp((s) => s.city.net)
  const km = useMemo(() => sum(net.pipes.map((p) => p.length)) / 1000, [net])
  const meters = useMemo(() => sum(net.nodes.map((n) => n.meters)), [net])
  return (
    <Card title="Look under the street">
      <p>{fmt(km)} kilometers of main, {fmt(meters)} customers, and three gates where gas comes in at 60 psi.</p>
      <p>The utility's own maps aren't public, so this network is a reconstruction. It follows Bentonville's real streets and addresses, and every pipe is sized to carry a 0°F morning.</p>
      <PressureKey />
      <p className="note">Color is pressure. The moving light shows which way gas flows, sped up.</p>
    </Card>
  )
}

function Cold() {
  const { tempF, gates, result, city } = useApp()
  const { out } = result
  const short = out.out + out.weak
  return (
    <Card title="Cold is the first test">
      <p>Most of this gas is heat. As the temperature drops everyone draws more, and pressure sags at the ends of the lines.</p>
      <Slider label="Outside, 7 am" value={tempF} min={-20} max={60} show={deg(tempF)} onChange={(v) => set({ tempF: v })} />
      <Gates names={city.net.gates.map((g) => g.name)} on={gates} onChange={(g) => set({ gates: g })} />
      <p className="verdict" aria-live="polite">
        {short === 0
          ? <>Lowest pressure is <b>{out.minPsig.toFixed(0)} psi</b>. Everyone has heat.</>
          : <><b>{fmt(out.out)}</b> customers have lost gas and <b>{fmt(out.weak)}</b> are running short.</>}
      </p>
      <PressureKey />
      <p>In February 2021, about 2,300 customers in nearby Pea Ridge lost gas when pressure fell in a line. Crews had to shut every meter, purge the pipes, and relight each home by hand.</p>
    </Card>
  )
}

function Hit() {
  const { strike, result, calm } = useApp()
  if (!strike || !result.strike) return <Card title="Suppose it had been a leak"><p>Picture a backhoe catching the main under Walton Boulevard.</p></Card>
  const supply = sum(calm.state.gate) * M3H
  const before = 59.8
  return (
    <Card title="Suppose it had been a leak">
      <p>Same corner, same mild morning, but this time a backhoe opens the 8-inch main under Walton Boulevard.</p>
      <Slider label="Hole" value={strike.hole} min={0.25} max={4} step={0.25} show={`${strike.hole}″`} onChange={(hole) => set({ strike: { ...WALTON, hole } })} />
      <div className="pair">
        <Bar name="Gas escaping" note="as a share of what the whole city is burning" v={result.strike.loss / supply} show={pct(result.strike.loss / supply)} max={1.5} />
        <Bar name="Pressure drop at the hole" note="out of 60 psi" v={(before - result.strike.psig) / 60} show={`${Math.max(0, before - result.strike.psig).toFixed(1)} psi`} max={1.5} />
      </div>
      <p className="verdict" aria-live="polite">{result.out.out + result.out.weak === 0 ? <>Customers who notice their heat fail: <b>none</b>.</> : <><b>{fmt(result.out.out + result.out.weak)}</b> customers run short.</>}</p>
      <p>The South gate is close by, and it simply sends more gas. Nothing goes cold, so nothing tells anyone.</p>
    </Card>
  )
}
const Bar = ({ name, note, v, show, max }: { name: string; note: string; v: number; show: string; max: number }) => (
  <div className="bar"><span><b>{show}</b> {name}<small>{note}</small></span><i><u style={{ width: `${Math.min(100, (v / max) * 100)}%` }} /></i></div>
)

function Hear() {
  const { hole, sim } = useApp()
  const shares = useMemo(() => HOLE_NAMES.map((_, k) => sim.hears(k, 'all').share), [sim])
  return (
    <Card title="What a gauge can feel">
      <p>Now put a pressure gauge at all {fmt(sim.net.nodes.length)} junctions, far more than any city would. Yellow mains are where at least one gauge would see a hole. Gray ones leak without moving any needle.</p>
      <Choice label="Hole size" value={hole} options={HOLE_NAMES.map((name, v) => ({ v, name }))} onChange={(v) => set({ hole: v })} />
      <p className="verdict" aria-live="polite">A {HOLE_NAMES[hole]} hole goes unseen on <b>{pct(1 - shares[hole])}</b> of the network.</p>
      <p>No number of gauges finds most of the small ones. A nose does. That's why gas has a smell.</p>
      <p className="note">A gauge counts as seeing a leak when its reading falls ½ psi or more, on a 38°F morning.</p>
    </Card>
  )
}

function Place() {
  const { gauges, showPlan, sim, hole } = useApp()
  const plan = sim.plan(hole)
  const mine = sim.hears(hole, gauges).share
  const best = plan.curve[4]
  return (
    <Card title="You get five gauges">
      <p>For bigger holes, gauges do help, if they're in the right places. Click the map to place five, and try to cover the most main for a 1″ hole.</p>
      <div className="score" aria-live="polite">
        <Row name="Yours" v={mine} n={`${gauges.length} of 5`} on />
        {showPlan && <Row name="Computer's" v={best} n="5" />}
        <Row name="One at every junction" v={sim.hears(hole, 'all').share} n={fmt(sim.net.nodes.length)} />
      </div>
      <div className="row">
        <button className="btn" onClick={() => set({ showPlan: !showPlan })} aria-pressed={showPlan}>{showPlan ? "Hide the computer's" : "Show the computer's"}</button>
        <button className="btn quiet" disabled={!gauges.length} onClick={() => set({ gauges: [] })}>Clear</button>
      </div>
      {showPlan && <p>The map now shows its coverage. It puts each gauge wherever it uncovers the most new main. Look at the gray left near the gates: a gate holds its pressure steady, and that hides the leak.</p>}
    </Card>
  )
}
const Row = ({ name, v, n, on }: { name: string; v: number; n: string; on?: boolean }) => (
  <div className={on ? 'srow on' : 'srow'}><span>{name}<small>{n}</small></span><i><u style={{ width: pct(v) }} /></i><b>{pct(v)}</b></div>
)

function Cut() {
  const { city } = useApp()
  const top = useMemo(() => {
    const seen = new Set<string>()
    return city.cuts.map((lost, e) => ({ lost, e })).sort((a, b) => b.lost - a.lost).filter(({ e }) => { const s = city.net.pipes[e].street; return !seen.has(s) && !!seen.add(s) }).slice(0, 5)
  }, [city])
  const spare = useMemo(() => city.cuts.filter((c) => c === 0).length / city.cuts.length, [city])
  const go = (e: number) => {
    const p = city.net.pipes[e].path, k = 2 * Math.floor(p.length / 4)
    stage!.rig.fly({ x: p[k], z: p[k + 1], dist: 5000, tilt: 46 }, 1.4)
    set({ selected: e })
  }
  return (
    <Card title="Some streets carry a town">
      <p>Shut any one main on a 0°F morning. For {pct(spare)} of them nobody notices, because gas finds another way round. For a few, thousands go cold.</p>
      <ol className="worst">
        {top.map(({ lost, e }) => (
          <li key={e}><button onClick={() => go(e)}><span>{street(city.net.pipes[e].street)}<small>{city.net.pipes[e].nominal}″ main</small></span><i><u style={{ width: `${(lost / top[0].lost) * 100}%` }} /></i><b>{fmt(lost)}</b></button></li>
        ))}
      </ol>
      <p className="note">Customers left short or without gas. Found by shutting each of {fmt(city.cuts.length)} mains in turn and solving the network again.</p>
    </Card>
  )
}

function Yours() {
  const [open, setOpen] = useState(false)
  return (
    <section className="last">
      <div className="card">
        <h2>Now you run it</h2>
        <p>Pick a morning, hit a main, close a gate, and see who loses heat.</p>
        <button className="btn go" onClick={() => openLab()}>Open the simulator</button>
        <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>What's real here, and what isn't</button>
        {open && <About />}
        <p className="note">Smell gas? Leave, then call 911 and your utility from outside. Digging? Call 811 first.</p>
      </div>
    </section>
  )
}

export function About() {
  return (
    <div className="about">
      <h3>Real</h3>
      <p>Streets, buildings, addresses, terrain, water and flood zones, from public records. The physics: compressible flow with friction in every pipe, balanced at every junction, solved in your browser in a few thousandths of a second.</p>
      <h3>Reconstructed</h3>
      <p>The pipes. Routes follow streets; sizes, ages and materials are estimates; gate locations are approximate. Building heights are estimated. Heating demand uses typical patterns, not meter readings. Elevation doesn't affect pressure here.</p>
      <h3>Never use it for</h3>
      <p>Digging, or any safety decision. This isn't Black Hills Energy's map, and the utility had no part in it.</p>
      <h3>Sources</h3>
      <p>
        <a href="https://www.4029tv.com/article/bentonville-natural-gas-lines/69798617">4029 News</a> and <a href="https://www.nwahomepage.com/news/black-hills-energy-explains-cause-of-natural-gas-odor-in-bentonville/">KNWA</a> on December 17;{' '}
        <a href="https://www.law.cornell.edu/cfr/text/49/192.625">49 CFR 192.625</a> on odorant;{' '}
        <a href="https://www.nwaonline.com/news/2021/feb/16/thousands-endure-frigid-temperatures-without-heat/">Northwest Arkansas Democrat-Gazette</a> on Pea Ridge.
        Map data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, City of Bentonville GIS, FEMA, ARDOT, US Census Bureau and USGS.
      </p>
    </div>
  )
}
