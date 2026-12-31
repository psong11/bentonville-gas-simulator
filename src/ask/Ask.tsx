import type Anthropic from '@anthropic-ai/sdk'
import { useEffect, useRef, useState } from 'react'
import { DOING, runTool } from './tools.ts'

type Msg = Anthropic.Beta.BetaMessageParam
type Block = Anthropic.Beta.BetaContentBlock
interface Line { who: 'you' | 'it' | 'did' | 'error'; text: string }

const TRY = ['How cold can it get before homes lose gas?', 'Which single main matters most? Show me what happens without it.', 'Where would you put three gauges to catch a 1-inch leak?']

// Kept outside the component so closing the panel doesn't lose the thread.
let history: Msg[] = []
let kept: Line[] = []

async function turn(messages: Msg[], signal: AbortSignal, onText: (t: string) => void): Promise<{ content: Block[]; stop_reason: string }> {
  const res = await fetch('/api/ask', { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages }) })
  if (!res.ok || !res.body) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "The assistant can't be reached.")
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    buf += value ?? ''
    const lines = buf.split('\n')
    buf = lines.pop()!
    for (const l of lines) {
      const m = JSON.parse(l)
      if (m.text) onText(m.text)
      if (m.error) throw new Error(m.error)
      if (m.done) return m.done
    }
    if (done) throw new Error('The answer was cut off. Try again.')
  }
}

export function Ask({ close }: { close: () => void }) {
  const [lines, setLines] = useState<Line[]>(kept)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const stop = useRef<AbortController | null>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { kept = lines; end.current?.scrollIntoView({ block: 'nearest' }) }, [lines])
  useEffect(() => () => stop.current?.abort(), [])

  const ask = async (text: string) => {
    text = text.trim().slice(0, 600)
    if (!text || busy) return
    setQ('')
    setBusy(true)
    const add = (l: Line) => setLines((v) => [...v, l])
    add({ who: 'you', text })
    const before = history
    let msgs: Msg[] = [...history, { role: 'user', content: text }]
    const ac = (stop.current = new AbortController())
    try {
      for (let i = 0; i < 10; i++) {
        let open = false
        const r = await turn(msgs, ac.signal, (t) => {
          const more = open
          open = true
          setLines((v) => (more ? [...v.slice(0, -1), { who: 'it', text: v.at(-1)!.text + t }] : [...v, { who: 'it', text: t }]))
        })
        if (r.stop_reason === 'refusal') throw new Error("It won't answer that one. Ask something else about the network.")
        msgs = [...msgs, { role: 'assistant', content: r.content as Anthropic.Beta.BetaContentBlockParam[] }]
        if (r.stop_reason !== 'tool_use') {
          if (r.stop_reason !== 'end_turn') throw new Error('The answer ran too long. Try a narrower question.')
          history = msgs
          return
        }
        const results = r.content.filter((b) => b.type === 'tool_use').map((b) => {
          add({ who: 'did', text: DOING[b.name] ?? b.name })
          return { type: 'tool_result' as const, tool_use_id: b.id, ...runTool(b.name, b.input) }
        })
        msgs = [...msgs, { role: 'user', content: results }]
      }
      throw new Error('That took too many steps. Try a narrower question.')
    } catch (e) {
      history = before
      if (!ac.signal.aborted) add({ who: 'error', text: e instanceof Error ? e.message : String(e) })
    } finally { setBusy(false) }
  }

  return (
    <div className="panel ask">
      <button className="close" aria-label="Close" onClick={close}>×</button>
      <h2>Ask the network</h2>
      <div className="talk" aria-live="polite">
        {lines.length === 0 && <><p>Claude runs the simulator for you and tells you what happened.</p>{TRY.map((t) => <button key={t} className="try" onClick={() => ask(t)}>{t}</button>)}</>}
        {lines.map((l, i) => <p key={i} className={l.who}>{l.text}</p>)}
        {busy && lines.at(-1)?.who !== 'it' && <p className="did wait">Working</p>}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void ask(q) }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask a question" aria-label="Ask a question" maxLength={600} autoFocus />
        {busy ? <button type="button" className="btn quiet" onClick={() => stop.current?.abort()}>Stop</button> : <button className="btn" disabled={!q.trim()}>Ask</button>}
      </form>
      {lines.length > 0 && !busy && <button className="link" onClick={() => { history = []; setLines([]) }}>New conversation</button>}
    </div>
  )
}
