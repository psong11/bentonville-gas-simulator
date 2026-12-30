import type { Network } from './engine/types.ts'

export interface Place { name: string; at: [number, number] }
export interface CityMeta {
  box: { x0: number; x1: number; z0: number; z1: number }
  bias: { x: number; z: number }
  terrain: { w: number; h: number; lo: number; hi: number }
  buildings: number
  streets: number
  areas: { k: 'water' | 'wood' | 'park'; r: number[][] }[]
  creeks: number[][]
  flood: number[][][]
  places: Record<'square' | 'jwalton' | 'school' | 'homeoffice' | 'bridges' | 'hospital', Place>
}
export interface City {
  meta: CityMeta
  net: Network
  heights: Uint16Array
  buildings: Int16Array
  streets: Int16Array
  /** Customers left short if this main is shut on the design morning. */
  cuts: number[]
  leaks: Uint8Array
}

const get = async (f: string) => {
  const r = await fetch(`/city/${f}`)
  if (!r.ok) throw new Error(`Couldn't load ${f} (${r.status})`)
  return r
}

export async function loadCity(onProgress: (share: number) => void): Promise<City> {
  let done = 0
  const step = <T,>(v: T) => { onProgress(++done / 7); return v }
  const json = (f: string) => get(f).then((r) => r.json()).then(step)
  const bin = (f: string) => get(f).then((r) => r.arrayBuffer()).then(step)
  const [meta, net, cuts, h, b, s, l] = await Promise.all([json('city.json'), json('network.json'), json('cuts.json'), bin('terrain.bin'), bin('buildings.bin'), bin('streets.bin'), bin('leaks.bin')])
  return { meta, net, cuts: cuts.lost, heights: new Uint16Array(h), buildings: new Int16Array(b), streets: new Int16Array(s), leaks: new Uint8Array(l) }
}
