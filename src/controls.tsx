import type { ReactNode } from 'react'

export function Slider({ label, value, min, max, step = 1, onChange, show, ticks }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; show: string; ticks?: string[] }) {
  return (
    <label className="slider">
      <span className="slider-top"><span>{label}</span><output>{show}</output></span>
      <input type="range" min={min} max={max} step={step} value={value} aria-valuetext={show} style={{ ['--at' as string]: `${((value - min) / (max - min)) * 100}%` }} onChange={(e) => onChange(Number(e.target.value))} />
      {ticks && <span className="ticks" aria-hidden="true">{ticks.map((t) => <i key={t}>{t}</i>)}</span>}
    </label>
  )
}

export function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { v: T; name: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="choice" role="group" aria-label={label}>
      {options.map((o) => <button key={o.v} type="button" aria-pressed={o.v === value} onClick={() => onChange(o.v)}>{o.name}</button>)}
    </div>
  )
}

export function Gates({ names, on, onChange }: { names: string[]; on: boolean[]; onChange: (g: boolean[]) => void }) {
  return (
    <div className="gates" role="group" aria-label="Gates supplying the city">
      {names.map((n, i) => (
        <button key={n} type="button" role="switch" aria-checked={on[i]} onClick={() => onChange(on.map((v, k) => (k === i ? !v : v)))}>
          <i />{n.replace(' gate', '')}
        </button>
      ))}
    </div>
  )
}
