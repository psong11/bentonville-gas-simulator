/**
 * Turns raw public GIS into the compact model the app loads.
 *
 *   data/raw/*  →  public/city/{network.json, city.json, terrain.bin, buildings.bin, streets.bin}
 *
 * The gas network is a reconstruction. Real distribution maps aren't public, so
 * mains follow real streets, loads come from real addresses and buildings, ages
 * from Census housing data, and sizes from an engineering design pass using the
 * same solver the app runs.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { demandAt, outcome } from '../src/engine/demand.ts'
import { fromPsig, GasSolver, GATE_PSIG } from '../src/engine/gas.ts'
import type { FloodZone, Material, Network, NetNode, NetPipe, RoadClass } from '../src/engine/types.ts'
import { BBOX } from './bbox.ts'

const RAW = new URL('../data/raw/', import.meta.url).pathname
const OUT = new URL('../public/city/', import.meta.url).pathname
mkdirSync(OUT, { recursive: true })
type Pt = [number, number]
type Geo = { features: { geometry: { type: string; coordinates: any } | null; properties: Record<string, any> }[] }
const geo = (n: string): Geo => JSON.parse(readFileSync(RAW + n, 'utf8'))

// ------------------------------------------------------------- projection --
const ORIGIN = { lon: -94.2088, lat: 36.3729 } // the downtown square
const KY = 111_132.95 - 559.85 * Math.cos((2 * ORIGIN.lat * Math.PI) / 180)
const KX = 111_412.84 * Math.cos((ORIGIN.lat * Math.PI) / 180) - 93.5 * Math.cos((3 * ORIGIN.lat * Math.PI) / 180)
const proj = (lon: number, lat: number): Pt => [(lon - ORIGIN.lon) * KX, -(lat - ORIGIN.lat) * KY]
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
const plen = (p: Pt[]) => p.slice(1).reduce((s, q, i) => s + dist(p[i], q), 0)
const r1 = (v: number) => Math.round(v * 10) / 10

/** Stable 0–1 hash, so every segment of a street shares its history. */
const hash = (s: string) => {
  let h = 2166136261
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  h = Math.imul(h ^ (h >>> 15), 2246822507)
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296
}

class Zones<T> {
  private items: { box: number[]; rings: Pt[][]; label: T }[] = []
  constructor(fc: Geo, label: (p: Record<string, any>) => T) {
    for (const f of fc.features) {
      if (!f.geometry) continue
      const polys = f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [f.geometry.coordinates]
      for (const rings of polys as Pt[][][]) {
        const xs = rings[0].map((p) => p[0]), ys = rings[0].map((p) => p[1])
        const min = (a: number[]) => a.reduce((m, v) => Math.min(m, v), Infinity), max = (a: number[]) => a.reduce((m, v) => Math.max(m, v), -Infinity)
        this.items.push({ box: [min(xs), min(ys), max(xs), max(ys)], rings, label: label(f.properties) })
      }
    }
  }
  at(x: number, y: number): T | null {
    for (const { box, rings, label } of this.items) {
      if (x < box[0] || x > box[2] || y < box[1] || y > box[3]) continue
      let inside = false
      for (const r of rings)
        for (let i = 0, j = r.length - 1; i < r.length; j = i++)
          if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) inside = !inside
      if (inside) return label
    }
    return null
  }
}

// ----------------------------------------------------------- street graph --
interface Edge { a: number; b: number; path: Pt[]; street: string; road: RoadClass; dead?: boolean }
const RANK = { arterial: 0, collector: 1, local: 2 }

function streetGraph() {
  const raw = geo('centerlines.geojson').features.filter((f) => {
    const p = f.properties
    return f.geometry && p.LPostalCity === 'BENTONVILLE' && (p.MPH ?? 25) >= 15 && !/INTERSTATE|RAMP|US HWY 71/.test(p.FullStreetName ?? '')
  })
  const ids = new Map<string, number>()
  const pts: Pt[] = []
  const nodeAt = (p: Pt) => {
    const k = `${Math.round(p[0])},${Math.round(p[1])}`
    if (!ids.has(k)) { ids.set(k, pts.length); pts.push(p) }
    return ids.get(k)!
  }
  let edges: Edge[] = []
  for (const f of raw) {
    const path = (f.geometry!.coordinates as Pt[]).map((c) => proj(c[0], c[1]))
    const [lon, lat] = f.geometry!.coordinates[0]
    if (lon < BBOX.w || lon > BBOX.e || lat < BBOX.s || lat > BBOX.n) continue
    const a = nodeAt(path[0]), b = nodeAt(path.at(-1)!)
    const p = f.properties
    const mph = p.MPH ?? 25
    const road: RoadClass = p.ROAD_DESIGN === 'Dual Carriageway' || mph >= 40 || (p.LANES ?? 2) >= 4 ? 'arterial' : mph >= 30 ? 'collector' : 'local'
    if (a !== b) edges.push({ a, b, path, street: (p.FullStreetName ?? '').trim() || 'Unnamed street', road })
  }

  // Merge junctions closer than 32 m: divided roads and roundabouts become one crossing.
  const group = pts.map((_, i) => i)
  const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i])))
  const cell = new Map<string, number[]>()
  pts.forEach((p, i) => {
    const cx = Math.floor(p[0] / 32), cz = Math.floor(p[1] / 32)
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++)
      for (const j of cell.get(`${cx + dx},${cz + dz}`) ?? []) if (dist(p, pts[j]) < 32) group[find(i)] = find(j)
    const k = `${cx},${cz}`
    cell.set(k, [...(cell.get(k) ?? []), i])
  })
  const members = new Map<number, Pt[]>()
  pts.forEach((p, i) => members.set(find(i), [...(members.get(find(i)) ?? []), p]))
  const centre = new Map([...members].map(([k, ps]) => [k, [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length] as Pt]))
  edges = edges.map((e) => {
    const a = find(e.a), b = find(e.b)
    return { ...e, a, b, path: [centre.get(a)!, ...e.path.slice(1, -1), centre.get(b)!] }
  }).filter((e) => e.a !== e.b)

  const live = () => edges.filter((e) => !e.dead)
  const incident = () => {
    const m = new Map<number, Edge[]>()
    for (const e of live()) for (const n of [e.a, e.b]) m.set(n, [...(m.get(n) ?? []), e])
    return m
  }
  const dedupe = () => {
    const best = new Map<string, Edge>()
    for (const e of live()) {
      const k = e.a < e.b ? `${e.a},${e.b}` : `${e.b},${e.a}`
      const o = best.get(k)
      if (!o) best.set(k, e)
      else {
        const keep = plen(e.path) < plen(o.path) ? e : o
        const drop = keep === e ? o : e
        // Two routes between the same corners count as one main unless they're really different streets.
        if (plen(drop.path) > 1.6 * plen(keep.path)) continue
        if (RANK[drop.road] < RANK[keep.road]) { keep.road = drop.road; keep.street = drop.street }
        drop.dead = true
        best.set(k, keep)
      }
    }
  }
  const largest = () => {
    const inc = incident()
    const seen = new Set<number>()
    let top: Set<number> = new Set()
    for (const s of inc.keys()) {
      if (seen.has(s)) continue
      const comp = new Set([s]), stack = [s]
      while (stack.length) for (const e of inc.get(stack.pop()!)!) for (const n of [e.a, e.b]) if (!comp.has(n)) { comp.add(n); stack.push(n) }
      comp.forEach((n) => seen.add(n))
      if (comp.size > top.size) top = comp
    }
    for (const e of live()) if (!top.has(e.a)) e.dead = true
  }
  const straighten = () => {
    for (let changed = true; changed; ) {
      changed = false
      const touched = new Set<number>()
      for (const [n, es] of incident()) {
        if (es.length !== 2 || touched.has(n)) continue
        const [e, f] = es
        const na = e.a === n ? e.b : e.a, nb = f.a === n ? f.b : f.a
        if (na === nb || na === n || nb === n || [na, nb].some((k) => touched.has(k))) continue
        const p1 = e.b === n ? e.path : [...e.path].reverse()
        const p2 = f.a === n ? f.path : [...f.path].reverse()
        const longer = plen(e.path) >= plen(f.path) ? e : f
        e.dead = f.dead = true
        edges.push({ a: na, b: nb, path: [...p1, ...p2.slice(1)], street: longer.street, road: RANK[e.road] < RANK[f.road] ? e.road : f.road })
        ;[n, na, nb].forEach((k) => touched.add(k))
        changed = true
      }
      edges = live()
      dedupe()
    }
  }
  const prune = (min: number) => {
    for (const [, es] of incident()) if (es.length === 1 && plen(es[0].path) < min) es[0].dead = true
    edges = live()
  }
  dedupe(); largest(); straighten(); prune(90); straighten(); prune(90); straighten(); largest()
  return { edges: live(), centre }
}

function thin(path: Pt[], tol: number): Pt[] {
  if (path.length < 3) return path
  let worst = 0, at = 0
  const [a, b] = [path[0], path.at(-1)!]
  const L = dist(a, b) || 1e-9
  for (let i = 1; i < path.length - 1; i++) {
    const p = path[i]
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (L * L)))
    const d = dist(p, [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])])
    if (d > worst) { worst = d; at = i }
  }
  return worst < tol ? [a, b] : [...thin(path.slice(0, at + 1), tol).slice(0, -1), ...thin(path.slice(at), tol)]
}

console.log('street graph')
const { edges, centre } = streetGraph()
const nodeIds = [...new Set(edges.flatMap((e) => [e.a, e.b]))]
const nodeIndex = new Map(nodeIds.map((k, i) => [k, i]))
console.log(`  ${nodeIds.length} junctions, ${edges.length} mains`)

// ------------------------------------------------------------- attributes --
console.log('attributes')
const sfha = new Zones(geo('flood_sfha.geojson'), () => '100yr' as FloodZone)
const f500 = new Zones(geo('flood_500yr.geojson'), () => '500yr' as FloodZone)
let ages: Zones<number | null> | null = null
try { ages = new Zones(geo('acs_block_groups.geojson'), (p) => p.median_year_built) } catch { /* optional */ }
const counts = geo('traffic_counts.geojson').features.filter((f) => f.geometry).map((f) => ({ p: proj(f.geometry!.coordinates[0], f.geometry!.coordinates[1]), v: f.properties.MostRecentADT ?? 0 }))
const unproj = (p: Pt): Pt => [p[0] / KX + ORIGIN.lon, -p[1] / KY + ORIGIN.lat]

/** Nominal inches → inside diameter in metres (SDR-11 polyethylene / standard steel). */
const SIZES = [2, 4, 6, 8, 12, 16]
const BORE: Record<Material, Record<number, number>> = {
  pe: { 2: 0.0493, 4: 0.0935, 6: 0.1377, 8: 0.1793, 12: 0.2651, 16: 0.3325 },
  steel: { 2: 0.0525, 4: 0.1023, 6: 0.1541, 8: 0.2027, 12: 0.3048, 16: 0.3873 },
}

const nodes: NetNode[] = nodeIds.map((k) => {
  const [x, z] = centre.get(k)!
  return { x: r1(x), z: r1(z), street: '', meters: 0, base: 0, heatHome: 0, heatLarge: 0 }
})
const pipes: NetPipe[] = edges.map((e) => {
  const path = thin(e.path, 2)
  const mid = path[Math.floor(path.length / 2)]
  const [lon, lat] = unproj(mid)
  const median = ages?.at(lon, lat) ?? Math.min(2012, 1955 + dist(mid, [0, 0]) / 90)
  // A street is laid once: jitter by street name, not by segment.
  const year = Math.round(Math.max(1948, Math.min(2024, median + (hash(e.street) - 0.5) * 22)))
  const material: Material = year < 1968 ? 'steel' : year < 1982 ? (hash(e.street + 'm') < 0.55 ? 'steel' : 'pe') : 'pe'
  let adt = 0
  if (e.road !== 'local') {
    const near = counts.map((c) => ({ d: dist(c.p, mid), v: c.v })).sort((a, b) => a.d - b.d)[0]
    if (near && near.d < 900) adt = near.v
  }
  const nominal = e.road === 'arterial' ? 6 : e.road === 'collector' ? 4 : 2
  return {
    a: nodeIndex.get(e.a)!, b: nodeIndex.get(e.b)!, length: r1(plen(e.path)), d: BORE[material][nominal], nominal, material, year,
    street: e.street, road: e.road, flood: sfha.at(lon, lat) ?? f500.at(lon, lat), adt, path: path.flatMap((p) => [r1(p[0]), r1(p[1])]),
  }
})
nodes.forEach((n, i) => {
  const near = pipes.filter((p) => p.a === i || p.b === i).sort((a, b) => RANK[a.road] - RANK[b.road] || b.length - a.length)
  const names = [...new Set(near.map((p) => p.street))]
  n.street = names.slice(0, 2).join(' & ')
})

// ----------------------------------------------------------------- loads ---
/** Nearest main, by a coarse grid of path samples. */
const grid = new Map<string, { p: Pt; e: number; t: number }[]>()
pipes.forEach((pipe, e) => {
  let run = 0
  for (let i = 2; i < pipe.path.length; i += 2) {
    const a: Pt = [pipe.path[i - 2], pipe.path[i - 1]], b: Pt = [pipe.path[i], pipe.path[i + 1]]
    const L = dist(a, b)
    for (let s = 0; s <= L; s += 15) {
      const p: Pt = [a[0] + ((b[0] - a[0]) * s) / (L || 1), a[1] + ((b[1] - a[1]) * s) / (L || 1)]
      const k = `${Math.floor(p[0] / 120)},${Math.floor(p[1] / 120)}`
      if (!grid.has(k)) grid.set(k, [])
      grid.get(k)!.push({ p, e, t: (run + s) / pipe.length })
    }
    run += L
  }
})
const nearestMain = (p: Pt, max: number) => {
  let best: { e: number; t: number } | null = null, bd = max
  const cx = Math.floor(p[0] / 120), cz = Math.floor(p[1] / 120), R = Math.ceil(max / 120)
  for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++)
    for (const s of grid.get(`${cx + dx},${cz + dz}`) ?? []) { const d = dist(p, s.p); if (d < bd) { bd = d; best = s } }
  return best
}
const endOf = (hit: { e: number; t: number }) => (hit.t < 0.5 ? pipes[hit.e].a : pipes[hit.e].b)

console.log('buildings')
const osm = JSON.parse(readFileSync(RAW + 'osm_buildings.json', 'utf8')).elements as any[]
interface Bldg { ring: Pt[]; area: number; h: number; c: Pt }
const bldgs: Bldg[] = []
for (const el of osm) {
  const rings: any[][] = el.type === 'way' ? [el.geometry] : (el.members ?? []).filter((m: any) => m.role === 'outer' && m.geometry).map((m: any) => m.geometry)
  for (const g of rings) {
    if (!g || g.length < 4) continue
    let ring = thin([...g.slice(0, -1), g[0]].map((p: any) => proj(p.lon, p.lat)), 0.9)
    // Douglas–Peucker needs distinct ends, so a closed ring is thinned in two halves.
    if (ring.length < 4) { const full = g.map((p: any) => proj(p.lon, p.lat)) as Pt[]; const h = full.length >> 1; ring = [...thin(full.slice(0, h + 1), 0.9).slice(0, -1), ...thin(full.slice(h), 0.9)] }
    ring = ring.slice(0, -1)
    if (ring.length < 3) continue
    let A = 0, cx = 0, cz = 0
    ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; const c = p[0] * q[1] - q[0] * p[1]; A += c; cx += (p[0] + q[0]) * c; cz += (p[1] + q[1]) * c })
    if (Math.abs(A) < 1) continue
    const c: Pt = [cx / (3 * A), cz / (3 * A)]
    if (A < 0) ring.reverse()
    const area = Math.abs(A) / 2
    if (area < 45) continue
    const t = el.tags ?? {}
    const lv = Number.parseFloat(t['building:levels'])
    const tagged = Number.parseFloat(t.height) || (lv ? lv * 3.6 + 1 : 0)
    const guess = area > 8000 ? 11 : area > 2500 ? 9 : area > 700 ? 7.5 : area > 320 ? 6.5 : 5
    bldgs.push({ ring, area, c, h: tagged || guess * (0.88 + 0.24 * hash(String(el.id))) })
  }
}

// Homes: ~0.11 therm per heating-degree-day, plus hot water and cooking.
const HOME_HEAT = (0.11 * 2.755) / 24, HOME_BASE = 0.045
// Large buildings: 25 Btu/h per ft² at a 60 °F difference, 60% of them on gas.
const LARGE_HEAT = 1.235e-4 * 0.6
let meters = 0, largeArea = 0
for (const f of geo('addresses.geojson').features) {
  if (!f.geometry) continue
  const hit = nearestMain(proj(f.geometry.coordinates[0], f.geometry.coordinates[1]), 180)
  if (!hit) continue
  const n = nodes[endOf(hit)]
  n.meters++; n.base += HOME_BASE; n.heatHome += HOME_HEAT; meters++
}
for (const b of bldgs) {
  if (b.area < 900) continue
  const hit = nearestMain(b.c, 260)
  if (!hit) continue
  nodes[endOf(hit)].heatLarge += b.area * LARGE_HEAT
  largeArea += b.area
}
console.log(`  ${bldgs.length} buildings, ${meters} customers, ${(largeArea / 1e6).toFixed(2)} km² of large floor area`)

// ----------------------------------------------------------------- gates ---
const GATES = [
  { near: proj(-94.2, 36.333), name: 'South gate' },
  { near: proj(-94.185, 36.395), name: 'Northeast gate' },
  { near: proj(-94.26, 36.37), name: 'West gate' },
]
const onBigRoad = new Set(pipes.filter((p) => p.road !== 'local').flatMap((p) => [p.a, p.b]))
const gates = GATES.map((g) => {
  const node = [...onBigRoad].sort((a, b) => dist([nodes[a].x, nodes[a].z], g.near) - dist([nodes[b].x, nodes[b].z], g.near))[0]
  Object.assign(nodes[node], { meters: 0, base: 0, heatHome: 0, heatLarge: 0 })
  return { node, name: g.name }
})
const net: Network = { nodes, pipes, gates }

// ---------------------------------------------------------------- sizing ---
/** Size mains the way a planner would: cold design morning, upsize whatever is losing pressure fastest. */
console.log('sizing')
const DESIGN = { tempF: 0, hour: 7 }
const TARGET_PSIG = 25
const setSize = (p: NetPipe, s: number) => { p.nominal = s; p.d = BORE[p.material][s] }
for (let round = 0; round < 120; round++) {
  const s = new GasSolver(net).solve({ demand: demandAt(net, DESIGN), gates: gates.map(() => fromPsig(GATE_PSIG)) })
  const o = outcome(net, s)
  if (round % 10 === 0) console.log(`  round ${round}: min ${o.minPsig.toFixed(1)} psig, out ${o.out}, asked ${(o.asked * 3600).toFixed(0)} m³/h, it ${s.iterations}, res ${s.residual.toExponential(1)}`)
  if (o.minPsig >= TARGET_PSIG) { console.log(`  met ${TARGET_PSIG} psig after ${round} rounds`); break }
  const grad = pipes.map((p, e) => ({ e, g: Math.abs(s.p[p.a] ** 2 - s.p[p.b] ** 2) / p.length })).filter(({ e }) => pipes[e].nominal < 16).sort((a, b) => b.g - a.g)
  for (const { e } of grad.slice(0, 24)) setSize(pipes[e], SIZES[SIZES.indexOf(pipes[e].nominal) + 1])
}
for (const p of pipes) p.d = Math.round(p.d * 1e4) / 1e4
for (const n of nodes) for (const k of ['base', 'heatHome', 'heatLarge'] as const) n[k] = Math.round(n[k] * 1e5) / 1e5
writeFileSync(OUT + 'network.json', JSON.stringify(net))
const bySize = SIZES.map((s) => `${s}"×${pipes.filter((p) => p.nominal === s).length}`).join(' ')
console.log(`  ${bySize}; ${(pipes.reduce((s, p) => s + p.length, 0) / 1000).toFixed(0)} km; steel ${pipes.filter((p) => p.material === 'steel').length}`)

// ----------------------------------------------------------------- model ---
const xs = nodes.map((n) => n.x), zs = nodes.map((n) => n.z)
const pad = 900
const [W, N] = proj(BBOX.w, BBOX.n), [E, S] = proj(BBOX.e, BBOX.s)
const box = { x0: Math.max(W + 60, Math.min(...xs) - pad), x1: Math.min(E - 60, Math.max(...xs) + pad), z0: Math.max(N + 60, Math.min(...zs) - pad), z1: Math.min(S - 60, Math.max(...zs) + pad) }
for (const k of Object.keys(box) as (keyof typeof box)[]) box[k] = Math.round(box[k])
const inside = (p: Pt, m = 0) => p[0] > box.x0 + m && p[0] < box.x1 - m && p[1] > box.z0 + m && p[1] < box.z1 - m
console.log('slab', box, `${((box.x1 - box.x0) / 1000).toFixed(1)}×${((box.z1 - box.z0) / 1000).toFixed(1)} km`)

// Terrain: tiled float32 TIFF from USGS 3DEP, resampled onto the slab.
const tif = readFileSync(RAW + 'dem.tif')
const tag: Record<number, [number, number]> = {}
{ const o = tif.readUInt32LE(4); for (let i = 0; i < tif.readUInt16LE(o); i++) { const p = o + 2 + 12 * i; const type = tif.readUInt16LE(p + 2), cnt = tif.readUInt32LE(p + 4); tag[tif.readUInt16LE(p)] = [cnt, type === 3 && cnt === 1 ? tif.readUInt16LE(p + 8) : tif.readUInt32LE(p + 8)] } }
const [demW, demH, tw, th] = [tag[256][1], tag[257][1], tag[322][1], tag[323][1]]
const across = Math.ceil(demW / tw)
const demAt = (i: number, j: number) => { const t = Math.floor(j / th) * across + Math.floor(i / tw); return tif.readFloatLE(tif.readUInt32LE(tag[324][1] + 4 * t) + 4 * ((j % th) * tw + (i % tw))) }
const elev = (x: number, z: number) => {
  const [lon, lat] = unproj([x, z])
  const u = Math.max(0, Math.min(demW - 1.001, ((lon - BBOX.w) / (BBOX.e - BBOX.w)) * demW - 0.5)), v = Math.max(0, Math.min(demH - 1.001, ((BBOX.n - lat) / (BBOX.n - BBOX.s)) * demH - 0.5))
  const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j
  return demAt(i, j) * (1 - a) * (1 - b) + demAt(i + 1, j) * a * (1 - b) + demAt(i, j + 1) * (1 - a) * b + demAt(i + 1, j + 1) * a * b
}
const TW = 320, TH = Math.round((TW * (box.z1 - box.z0)) / (box.x1 - box.x0))
const hs = new Float32Array(TW * TH)
for (let j = 0; j < TH; j++) for (let i = 0; i < TW; i++) hs[j * TW + i] = elev(box.x0 + ((box.x1 - box.x0) * i) / (TW - 1), box.z0 + ((box.z1 - box.z0) * j) / (TH - 1))
const lo = hs.reduce((a, b) => Math.min(a, b)), hi = hs.reduce((a, b) => Math.max(a, b))
writeFileSync(OUT + 'terrain.bin', Uint16Array.from(hs, (h) => Math.round((h - lo) * 100)))
console.log(`terrain ${TW}×${TH}, ${lo.toFixed(0)}–${hi.toFixed(0)} m`)

// Buildings: Int16 stream of [n, height dm, x0, z0, ...] in half-metres from the slab's corner… minus a bias to fit.
const bias = { x: (box.x0 + box.x1) / 2, z: (box.z0 + box.z1) / 2 }
const enc = (p: Pt) => [Math.round((p[0] - bias.x) * 4), Math.round((p[1] - bias.z) * 4)]
const kept = bldgs.filter((b) => b.ring.every((p) => inside(p, 12)))
writeFileSync(OUT + 'buildings.bin', Int16Array.from(kept.flatMap((b) => [b.ring.length, Math.round(b.h * 10), ...b.ring.flatMap(enc)])))

// Streets for the surface drawing: all of them, not just the ones with mains.
const streets: number[] = []
let nStreets = 0
for (const f of geo('centerlines.geojson').features) {
  if (!f.geometry || (f.properties.MPH ?? 25) < 10) continue
  const cs = f.geometry.coordinates as Pt[]
  if (!cs.some(([lon, lat]) => lon > BBOX.w && lon < BBOX.e && lat > BBOX.s && lat < BBOX.n)) continue
  const path = thin(cs.map((c) => proj(c[0], c[1])), 1.5)
  const mph = f.properties.MPH ?? 25
  const w = /INTERSTATE 49 HWY|US HWY 71/.test(f.properties.FullStreetName ?? '') ? 13 : f.properties.ROAD_DESIGN === 'Dual Carriageway' ? 9 : mph >= 40 ? 12 : mph >= 30 ? 9 : mph >= 20 ? 6.5 : 4
  for (let i = 0; i < path.length - 1; ) {
    while (i < path.length && !inside(path[i], 5)) i++
    let j = i
    while (j < path.length && inside(path[j], 5)) j++
    if (j - i >= 2) { streets.push(j - i, Math.round(w * 10), ...path.slice(i, j).flatMap(enc)); nStreets++ }
    i = j + 1
  }
}
writeFileSync(OUT + 'streets.bin', Int16Array.from(streets))

// Water, woods and parks become a painted ground mask.
const land = JSON.parse(readFileSync(RAW + 'osm_land.json', 'utf8')).elements as any[]
const areas: { k: 'water' | 'wood' | 'park'; r: number[][] }[] = []
const creeks: number[][] = []
const ringOut = (g: any[], tol: number) => { const full = g.map((p) => proj(p.lon, p.lat)) as Pt[]; const h = full.length >> 1; return [...thin(full.slice(0, h + 1), tol).slice(0, -1), ...thin(full.slice(h), tol)].flatMap((p) => p.map(Math.round)) }
const stitch = (parts: any[][]) => {
  const open = parts.map((p) => [...p]), rings: any[][] = []
  const same = (a: any, b: any) => a.lon === b.lon && a.lat === b.lat
  while (open.length) {
    const r = open.pop()!
    for (let hit = true; hit && !same(r[0], r.at(-1)); ) {
      hit = false
      for (let i = 0; i < open.length; i++) {
        const o = open[i], end = r.at(-1)
        if (same(o[0], end)) r.push(...o.slice(1)); else if (same(o.at(-1), end)) r.push(...o.reverse().slice(1)); else continue
        open.splice(i, 1); hit = true; break
      }
    }
    if (r.length > 3) rings.push(r)
  }
  return rings
}
for (const el of land) {
  const t = el.tags ?? {}
  if (t.waterway && el.geometry) { creeks.push(thin(el.geometry.map((p: any) => proj(p.lon, p.lat)), 4).flatMap((p) => p.map(Math.round))); continue }
  const k = t.natural === 'water' ? 'water' : t.natural === 'wood' || t.landuse === 'forest' ? 'wood' : t.leisure ? 'park' : null
  if (!k) continue
  const parts = (role: string) => stitch((el.members ?? []).filter((m: any) => m.geometry && m.role === role).map((m: any) => m.geometry))
  if (el.type === 'way') areas.push({ k, r: [ringOut(el.geometry, 3)] })
  else { const o = parts('outer'), i = parts('inner'); if (o.length) areas.push({ k, r: [...o, ...i].map((g) => ringOut(g, 3)) }) }
}
const flood = [...geo('flood_sfha.geojson').features].filter((f) => f.geometry).flatMap((f) => (f.geometry!.type === 'MultiPolygon' ? f.geometry!.coordinates : [f.geometry!.coordinates]) as Pt[][][]).map((rings) => rings.map((r) => ringOut(r.map((c) => ({ lon: c[0], lat: c[1] })), 8))).filter((rs) => rs[0].length >= 8 && rs[0].some((_, i) => i % 2 === 0 && inside([rs[0][i], rs[0][i + 1]])))

const at = (lon: number, lat: number) => proj(lon, lat).map(Math.round)
writeFileSync(OUT + 'city.json', JSON.stringify({
  box, bias, terrain: { w: TW, h: TH, lo: r1(lo), hi: r1(hi) }, buildings: kept.length, streets: nStreets, areas, creeks, flood,
  design: DESIGN,
  places: {
    square: { name: 'Downtown square', at: at(-94.2088, 36.3729) },
    jwalton: { name: 'J Street & Walton Boulevard', at: at(-94.1976, 36.3353) },
    school: { name: 'Bentonville High School', at: at(-94.1957, 36.3507) },
    homeoffice: { name: 'Walmart Home Office', at: at(-94.19, 36.3641) },
    bridges: { name: 'Crystal Bridges', at: at(-94.2036, 36.3826) },
    hospital: { name: 'Northwest Medical Center', at: at(-94.1908, 36.3394) },
  },
}))
console.log(`${kept.length} buildings, ${nStreets} streets, ${areas.length} land areas, ${flood.length} flood areas`)
