import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { loadCity } from './city.ts'
import { flags, paint } from './scene/lenses.ts'
import { Stage } from './scene/stage.ts'
import { boot, fromHash, set, useApp } from './store.ts'
import { Story } from './story/Story.tsx'
import { storyFlags } from './story/chapters.ts'

const Lab = lazy(() => import('./lab/Lab.tsx').then((m) => ({ default: m.Lab })))

/** The one 3D view, shared by the story and the simulator. */
export let stage: Stage | null = null

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  const [share, setShare] = useState(0)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let off = () => {}
    let gone = false
    loadCity(setShare)
      .then((city) => {
        if (gone) return
        boot(city, fromHash(location.hash, city) ?? {})
        const st = (stage = new Stage(city, canvas.current!, labels.current!))
        let net = city.net
        const draw = () => {
          const s = useApp.getState()
          if (s.result.net !== net) { net = s.result.net; st.setNetwork(net) }
          paint(st.mains, s)
          flags(st, s, s.mode === 'story' ? storyFlags(s) : [])
          st.mains.highlight = [s.selected, s.hover].filter((e): e is number => e !== null)
        }
        const un = useApp.subscribe(draw)
        draw()
        off = () => { un(); st.dispose(); stage = null }
        setReady(true)
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
    return () => { gone = true; off() }
  }, [])

  useEffect(() => {
    if (!ready) return
    const onHash = () => {
      const s = useApp.getState()
      const next = fromHash(location.hash, s.city)
      if (next && s.mode === 'story') set(next)
      if (!next && s.mode === 'lab') set({ mode: 'story' })
    }
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [ready])

  return (
    <>
      <div className="stage" aria-hidden="true">
        <canvas ref={canvas} />
        <div className="flags" ref={labels} />
      </div>
      {error ? (
        <div className="loading"><p>The city didn't load. {error}.</p><button className="btn" onClick={() => location.reload()}>Try again</button></div>
      ) : ready ? (
        <Screen />
      ) : (
        <div className="loading" role="status"><p>Building Bentonville</p><i style={{ transform: `scaleX(${share})` }} /></div>
      )}
    </>
  )
}

function Screen() {
  const mode = useApp((s) => s.mode)
  return mode === 'story' ? <Story /> : <Suspense fallback={null}><Lab /></Suspense>
}
