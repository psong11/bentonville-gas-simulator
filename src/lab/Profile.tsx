import { useEffect, useMemo, useRef, useState } from 'react'
import { psig } from '../engine/gas.ts'
import { fmt, street } from '../format.ts'
import { pressureColor } from '../scene/lenses.ts'
import { set, useApp } from '../store.ts'

const PAD = { l: 44, r: 16, t: 30, b: 28 }

/** Every main as a line: how far from a gate, and what pressure is left there. */
export function Profile() {
  const s = useApp()
  const ref = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [at, setAt] = useState<{ x: number; y: number; node: number } | null>(null)
  const { net } = s.city
  const dist = useMemo(() => s.sim.distance(s.gates, s.shut), [s.sim, s.gates, s.shut])
  const far = useMemo(() => Math.max(1000, ...dist.filter(Number.isFinite)), [dist])
  const lostTouch = useMemo(() => net.nodes.reduce((t, n, i) => t + (Number.isFinite(dist[i]) ? 0 : n.meters), 0), [dist, net])

  useEffect(() => {
    const c = ref.current!
    const ro = new ResizeObserver(() => setSize({ w: c.clientWidth, h: c.clientHeight }))
    ro.observe(c)
    return () => ro.disconnect()
  }, [])

  const X = (d: number) => PAD.l + (d / far) * (size.w - PAD.l - PAD.r)
  const Y = (g: number) => PAD.t + (1 - Math.min(62, Math.max(0, g)) / 62) * (size.h - PAD.t - PAD.b)

  useEffect(() => {
    const c = ref.current!, { w, h } = size
    if (!w) return
    const r = Math.min(2, devicePixelRatio)
    c.width = w * r
    c.height = h * r
    const g = c.getContext('2d')!
    g.scale(r, r)
    g.font = '500 12px "Overpass Variable", sans-serif'
    g.lineCap = 'round'
    const line = (x0: number, y0: number, x1: number, y1: number) => { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke() }
    g.textAlign = 'right'
    for (const v of [0, 20, 40, 60]) {
      g.strokeStyle = '#2a3034'
      g.lineWidth = 1
      line(PAD.l, Y(v), w - PAD.r, Y(v))
      g.fillStyle = '#a9b0b3'
      g.fillText(`${v}`, PAD.l - 8, Y(v) + 4)
    }
    g.textAlign = 'center'
    const step = far > 12_000 ? 4000 : far > 6000 ? 2000 : 1000
    for (let d = 0; d <= far; d += step) g.fillText(d ? `${d / 1000} km` : 'gate', X(d), h - 9)
    const calm = s.calm.state.p, now = s.result.state.p
    const each = (fn: (e: number, xa: number, xb: number) => void) => net.pipes.forEach((p, e) => { if (Number.isFinite(dist[p.a]) && Number.isFinite(dist[p.b]) && !s.shut.includes(e)) fn(e, X(dist[p.a]), X(dist[p.b])) })
    // Ghost of the same morning with nothing broken.
    const changed = s.strike || s.shut.length || s.gates.includes(false)
    if (changed) {
      g.strokeStyle = '#4a5257'
      g.lineWidth = 1
      each((e, xa, xb) => { const p = net.pipes[e]; line(xa, Y(psig(calm[p.a])), xb, Y(psig(calm[p.b]))) })
    }
    each((e, xa, xb) => {
      const p = net.pipes[e], a = psig(now[p.a]), b = psig(now[p.b])
      g.strokeStyle = pressureColor((a + b) / 2)
      g.lineWidth = p.nominal >= 8 ? 2.4 : 1.3
      if (s.result.strike && s.strike?.pipe === e) {
        const xm = xa + (xb - xa) * s.strike.t, ym = Y(s.result.strike.psig)
        line(xa, Y(a), xm, ym)
        line(xm, ym, xb, Y(b))
        g.fillStyle = '#ffd100'
        g.beginPath()
        g.arc(xm, ym, 5, 0, 7)
        g.fill()
      } else line(xa, Y(a), xb, Y(b))
    })
    // Service limit.
    g.strokeStyle = '#ff9447'
    g.setLineDash([5, 5])
    g.lineWidth = 1.2
    line(PAD.l, Y(15), w - PAD.r, Y(15))
    g.setLineDash([])
    g.textAlign = 'right'
    g.fillStyle = '#f1f0ea'
    g.fillText('homes start losing service at 15 psi', w - PAD.r, Y(15) + 15)
    for (const e of [s.selected, s.hover]) {
      if (e === null || !net.pipes[e]) continue
      const p = net.pipes[e]
      if (!Number.isFinite(dist[p.a]) || !Number.isFinite(dist[p.b])) continue
      g.strokeStyle = '#fff'
      g.lineWidth = 4
      line(X(dist[p.a]), Y(psig(now[p.a])), X(dist[p.b]), Y(psig(now[p.b])))
    }
    if (at) { g.fillStyle = '#fff'; g.beginPath(); g.arc(X(dist[at.node]), Y(psig(now[at.node])), 5, 0, 7); g.fill() }
  })

  const find = (cx: number, cy: number) => {
    const b = ref.current!.getBoundingClientRect()
    const x = cx - b.left, y = cy - b.top
    let node = -1, bd = 34
    net.nodes.forEach((_, i) => {
      if (!Number.isFinite(dist[i])) return
      const d = Math.hypot(X(dist[i]) - x, Y(psig(s.result.state.p[i])) - y)
      if (d < bd) { bd = d; node = i }
    })
    return node
  }
  const pipeAt = (node: number) => net.pipes.findIndex((p) => p.a === node || p.b === node)
  const tip = at && { ...at, g: psig(s.result.state.p[at.node]), n: net.nodes[at.node] }

  return (
    <figure className="profile">
      <figcaption>Pressure (psi) by distance from the nearest gate{lostTouch > 0 && <b> {fmt(lostTouch)} customers are cut off from every gate and not drawn</b>}</figcaption>
      <canvas
        ref={ref} role="img"
        aria-label={`Pressure falls from 60 psi at the gates to ${s.result.out.minPsig.toFixed(0)} psi at the lowest customer.`}
        onPointerMove={(e) => { const node = find(e.clientX, e.clientY); setAt(node < 0 ? null : { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY, node }); const h = node < 0 ? null : pipeAt(node); if (h !== s.hover) set({ hover: h }) }}
        onPointerLeave={() => { setAt(null); set({ hover: null }) }}
        onClick={(e) => { const node = find(e.clientX, e.clientY); if (node >= 0) set({ selected: pipeAt(node), ...(s.lens === 'hear' ? { lens: 'pressure' as const } : {}) }) }}
      />
      {tip && <div className="tip in" style={{ transform: `translate(${Math.min(tip.x + 14, size.w - 220)}px, ${Math.max(4, tip.y - 54)}px)` }}><b>{Math.max(0, tip.g).toFixed(1)} psi</b><span>{street(tip.n.street)}, {(dist[tip.node] / 1000).toFixed(1)} km out</span></div>}
    </figure>
  )
}
