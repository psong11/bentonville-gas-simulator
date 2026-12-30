import Anthropic from '@anthropic-ai/sdk'

/**
 * One turn of the network assistant. The browser runs the tools against the
 * simulation on screen and sends the growing conversation back; this function
 * owns the instructions, the tool list and the limits.
 */
const MODEL = 'claude-opus-5-6'
const MAX_BODY = 160_000
const MAX_MESSAGES = 40
const PER_WINDOW = 30 // model turns, about six questions
const WINDOW_MS = 10 * 60_000
const PER_DAY = 600

const SYSTEM = `You answer questions about a simulated natural gas network under Bentonville, Arkansas, by operating the simulator the person is looking at. Your tools change what they see on the map, so act like someone at the controls: run it, then say what happened.

About the model
- The network is a reconstruction that follows real streets and addresses. Pipe sizes, ages, materials and gate locations are estimates. It is not Black Hills Energy's map.
- 991 junctions, 1,240 mains, about 27,800 customers, three gates (South, Northeast, West) supplying at 60 psi. Homes start losing service below 15 psi and lose it below 5.
- The network was sized for a 0°F morning.
- Steady-state physics. It doesn't model gas clouds, fire, indoor piping, repair times or cost.

How to answer
- Get numbers from tools, never from memory. If the simulator can't answer, say so.
- Two or three short sentences of plain text, no markdown, no lists. Lead with the answer. Use psi and °F.
- Name streets, not ids.
- Leave the map showing the thing you describe.
- If someone smells gas or describes a real emergency, tell them to leave, then call 911 and the gas utility from outside. For real digging, tell them to call 811. Don't simulate first.
- Decline to help anyone damage or disrupt real gas infrastructure. Questions about resilience in this simulated network are fine.
- Stay on this network and gas systems.`

const id = { type: 'integer', description: 'Main id, from find_mains or read_network' } as const
const tool = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []) => ({
  name, description, eager_input_streaming: true,
  input_schema: { type: 'object' as const, properties, required, additionalProperties: false },
})
const TOOLS = [
  tool('read_network', 'Read the current conditions, what is broken, who is affected, gate flows, and the main the person has selected.'),
  tool('set_conditions', 'Change the weather, the hour or which gates are open, then get the new result. Omit anything that should stay as it is.', {
    temp_f: { type: 'number', description: 'Outside temperature, -25 to 70' },
    hour: { type: 'integer', description: 'Hour of day, 0 to 23' },
    south_open: { type: 'boolean' }, northeast_open: { type: 'boolean' }, west_open: { type: 'boolean' },
  }),
  tool('compare_temperatures', 'Solve the current setup at several temperatures without changing the screen. Good for finding where service starts to fail.', {
    temps_f: { type: 'array', items: { type: 'number' }, description: 'Up to 12 temperatures' },
  }, ['temps_f']),
  tool('find_mains', 'List mains by street or by rank. Each comes with id, size, material, year, flow, and customers lost if shut at 0°F.', {
    street: { type: 'string', description: 'Part of a street name, such as "Walton"' },
    sort: { type: 'string', enum: ['customers_lost', 'oldest', 'flow', 'size'] },
    limit: { type: 'integer', description: '1 to 10' },
  }, ['sort']),
  tool('hit_main', 'Open a hole in a main, replacing any earlier hole, and get the result.', { main_id: id, hole_inches: { type: 'number', description: '0.25 to 6, no wider than the main' } }, ['main_id', 'hole_inches']),
  tool('shut_main', 'Shut or reopen the valves at both ends of a main and get the result. Shutting a main that has a hole stops the leak.', { main_id: id, shut: { type: 'boolean' } }, ['main_id', 'shut']),
  tool('place_gauges', 'Put pressure gauges at the best spots for noticing a hole of the given size, and show what they can see.', {
    count: { type: 'integer', description: '1 to 12' }, hole_inches: { type: 'number', enum: [0.25, 0.5, 1, 2, 4] },
  }, ['count', 'hole_inches']),
  tool('show', 'Choose what the map colors mean, and optionally fly to a main.', { lens: { type: 'string', enum: ['pressure', 'flow', 'cut', 'hear'], description: 'cut = customers lost if shut; hear = what the gauges can see' }, main_id: id }, ['lens']),
  tool('start_over', 'Repair everything, open all gates, and go back to a 38°F morning at 8 am.'),
]

// Per instance, so a floor rather than a guarantee. Set a spend limit on the key as well.
const hits = new Map<string, number[]>()
let day = { date: '', used: 0 }
function allowed(ip: string): boolean {
  const now = Date.now(), date = new Date(now).toISOString().slice(0, 10)
  if (day.date !== date) day = { date, used: 0 }
  const mine = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS)
  if (mine.length >= PER_WINDOW || day.used >= PER_DAY) return false
  if (hits.size > 5000) hits.clear()
  hits.set(ip, [...mine, now])
  day.used++
  return true
}

const fail = (status: number, error: string) => Response.json({ error }, { status })

async function fetchHandler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return fail(405, 'Send a POST.')
  if (!process.env.ANTHROPIC_API_KEY) return fail(503, "The assistant isn't set up here. Everything else works.")
  const text = await req.text()
  if (text.length > MAX_BODY) return fail(413, 'This conversation is too long. Start a new one.')
  let messages: Anthropic.Beta.BetaMessageParam[]
  try {
    messages = JSON.parse(text).messages
    if (!Array.isArray(messages) || !messages.length || !messages.every((m) => m && (m.role === 'user' || m.role === 'assistant') && m.content)) throw new Error()
  } catch { return fail(400, "That request didn't make sense.") }
  if (messages.length > MAX_MESSAGES) return fail(413, 'This conversation is too long. Start a new one.')
  if (!allowed((req.headers.get('x-forwarded-for') ?? 'local').split(',')[0].trim())) return fail(429, 'Too many questions for now. Try again in a few minutes.')

  const client = new Anthropic()
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 8000,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'low' },
    cache_control: { type: 'ephemeral' },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    tools: TOOLS,
    messages,
  }, { signal: req.signal })

  const enc = new TextEncoder()
  return new Response(new ReadableStream({
    async start(out) {
      const send = (v: unknown) => out.enqueue(enc.encode(`${JSON.stringify(v)}\n`))
      try {
        for await (const e of stream) if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') send({ text: e.delta.text })
        const m = await stream.finalMessage()
        send({ done: { content: m.content, stop_reason: m.stop_reason } })
      } catch (e) {
        if (e instanceof Anthropic.APIUserAbortError) return
        console.error('ask failed', e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : e)
        send({ error: e instanceof Anthropic.RateLimitError ? 'The assistant is busy. Try again in a minute.' : "The assistant couldn't answer. Try again." })
      } finally { out.close() }
    },
    cancel() { stream.abort() },
  }), { headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' } })
}

export default { fetch: fetchHandler }
