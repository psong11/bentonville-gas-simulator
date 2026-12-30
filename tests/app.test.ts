import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { City } from '../src/city.ts'
import { boot, fromHash, reset, set, toHash, useApp } from '../src/store.ts'
import ask from '../api/ask.ts'

const read = (f: string) => readFileSync(new URL(`../public/city/${f}`, import.meta.url))
const json = (f: string) => JSON.parse(read(f).toString())
let city: City
beforeAll(() => {
  city = { meta: json('city.json'), net: json('network.json'), cuts: json('cuts.json').lost, heights: new Uint16Array(), buildings: new Int16Array(), streets: new Int16Array(), leaks: new Uint8Array(read('leaks.bin')) }
  boot(city)
})

describe('what the story says', () => {
  it('a 2-inch hole on Walton loses over a third of the city\'s gas and nobody runs short', () => {
    reset({ strike: { pipe: 698, t: 0.98, hole: 2 } })
    const { result, calm } = useApp.getState()
    expect(city.net.pipes[698].street).toContain('WALTON')
    expect(city.net.pipes[698].nominal).toBe(8)
    expect(result.strike!.loss / 3600 / calm.out.asked).toBeGreaterThan(0.33)
    expect(result.strike!.psig).toBeGreaterThan(58)
    expect(result.out.out + result.out.weak).toBe(0)
  })
  it('most quarter-inch leaks are invisible even with a gauge at every junction', () => {
    expect(useApp.getState().sim.hears(0, 'all').share).toBeLessThan(0.5)
  })
  it('live solves agree with the shipped list of what each cut costs', () => {
    for (const e of [1078, 906, 1167]) {
      reset({ tempF: 0, hour: 7, shut: [e] })
      const { out } = useApp.getState().result
      expect(out.out + out.weak).toBe(city.cuts[e])
    }
  })
  it('shutting the valves stops a leak', () => {
    reset({ strike: { pipe: 698, t: 0.5, hole: 4 } })
    set({ shut: [698] })
    expect(useApp.getState().result.strike).toBeNull()
  })
})

describe('share links', () => {
  it('round-trips', () => {
    reset({ tempF: -5, hour: 18, gates: [true, false, true], strike: { pipe: 698, t: 0.5, hole: 2 }, shut: [3, 9], lens: 'hear', gauges: [10, 20], hole: 1 })
    const back = fromHash(toHash(useApp.getState()), city)!
    expect(back).toMatchObject({ mode: 'lab', tempF: -5, hour: 18, gates: [true, false, true], strike: { pipe: 698, t: 0.5, hole: 2 }, shut: [3, 9], lens: 'hear', gauges: [10, 20], hole: 1 })
  })
  it('survives nonsense', () => {
    expect(fromHash('#lab?t=abc&h=99&x=9999,1,2&v=-1,x,5e9&g=2&l=zzz&m=99999&o=77', city)).toMatchObject({ tempF: 38, hour: 23, strike: null, shut: [], gates: [true, true, true], lens: 'pressure', gauges: [], hole: 4 })
    expect(fromHash('#elsewhere', city)).toBeNull()
  })
})

describe('assistant endpoint', () => {
  const post = (body: string) => ask.fetch(new Request('http://x/api/ask', { method: 'POST', body }))
  it('refuses bad requests before calling the model', async () => {
    const key = process.env.ANTHROPIC_API_KEY
    process.env.ANTHROPIC_API_KEY = 'test'
    try {
      expect((await ask.fetch(new Request('http://x/api/ask'))).status).toBe(405)
      expect((await post('nope')).status).toBe(400)
      expect((await post('{"messages":[]}')).status).toBe(400)
      expect((await post('{"messages":[{"role":"system","content":"x"}]}')).status).toBe(400)
      expect((await post('x'.repeat(200_000))).status).toBe(413)
      delete process.env.ANTHROPIC_API_KEY
      expect((await post('{}')).status).toBe(503)
    } finally { if (key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = key }
  })
})
