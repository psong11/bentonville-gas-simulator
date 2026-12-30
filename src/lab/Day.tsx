import { useEffect, useState } from 'react'
import { clock } from '../format.ts'
import { set, useApp } from '../store.ts'

const W = 340, H = 132, L = 30, B = 22, T = 8

/** The same setup at every hour, with the hour as the control. */
export function Day() {
  const { sim, tempF, gates, strike, shut, hour } = useApp()
  const [day, setDay] = useState<{ low: number[] } | null>(null)
  useEffect(() => {
    // 24 solves: wait for the slider to rest.
    const id = setTimeout(() => setDay(sim.day({ tempF, gates, strike, shut, hour: 0 })), 90)
    return () => clearTimeout(id)
  }, [sim, tempF, gates, strike, shut])
  const x = (h: number) => L + ((h + 0.5) / 24) * (W - L), y = (g: number) => T + (1 - Math.min(62, g) / 62) * (H - T - B)
  return (
    <figure className="day">
      <figcaption>Lowest pressure (psi) through the day <b>{clock(hour)}</b></figcaption>
      <div>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          {[0, 20, 40, 60].map((v) => <line key={v} x1={L} x2={W} y1={y(v)} y2={y(v)} className="grid" />)}
          <line x1={L} x2={W} y1={y(15)} y2={y(15)} className="limit" />
          <rect x={x(hour) - (W - L) / 48} width={(W - L) / 24} y={T} height={H - T - B} className="now" />
          {day && <path d={day.low.map((g, h) => `${h ? 'L' : 'M'}${x(h)} ${y(g)}`).join(' ')} className="low" />}
        </svg>
        {day && <span className="dot" style={{ left: `${(x(hour) / W) * 100}%`, top: `${(y(day.low[hour]) / H) * 100}%` }} />}
        {[0, 20, 40, 60].map((v) => <em key={v} style={{ top: `${(y(v) / H) * 100}%` }}>{v}</em>)}
        <span className="hours" aria-hidden="true">{[0, 6, 12, 18].map((h) => <i key={h} style={{ left: `${(x(h) / W) * 100}%` }}>{clock(h)}</i>)}</span>
        <input type="range" min={0} max={23} value={hour} aria-label="Hour of day" aria-valuetext={`${clock(hour)}${day ? `, lowest pressure ${day.low[hour].toFixed(0)} psi` : ''}`} style={{ left: `${(L / W) * 100}%` }} onChange={(e) => set({ hour: Number(e.target.value) })} />
      </div>
    </figure>
  )
}
