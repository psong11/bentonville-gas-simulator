import earcut from 'earcut'
import * as THREE from 'three'
import type { City } from '../city.ts'
import { DAY, glsl, NIGHT, surface } from './shared.ts'
import type { Terrain } from './terrain.ts'

const TALL = 1.7 // exaggerate heights a little, like any architect's model

/** Buildings, in tiles so the camera only draws what it can see. */
export function buildBuildings(city: City, terrain: Terrain): THREE.Group {
  const { buildings: B, meta: { bias, box } } = city
  const G = 10
  const tiles = Array.from({ length: G * G }, () => ({ pos: [] as number[], nor: [] as number[], mid: [] as number[], shade: [] as number[], idx: [] as number[] }))
  for (let i = 0; i < B.length; ) {
    const n = B[i++], hgt = (B[i++] / 10) * TALL
    const ring: number[] = []
    let cx = 0, cz = 0, low = Infinity
    for (let k = 0; k < n; k++) {
      const x = B[i++] / 4 + bias.x, z = B[i++] / 4 + bias.z
      ring.push(x, z)
      cx += x / n
      cz += z / n
      low = Math.min(low, terrain.at(x, z))
    }
    const tx = Math.min(G - 1, Math.floor(((cx - box.x0) / (box.x1 - box.x0)) * G)), tz = Math.min(G - 1, Math.floor(((cz - box.z0) / (box.z1 - box.z0)) * G))
    const t = tiles[tz * G + tx]
    const top = terrain.at(cx, cz) + hgt
    const v = (x: number, y: number, z: number, nx: number, ny: number, nz: number, s: number) => {
      t.pos.push(x, y, z)
      t.nor.push(nx * 127, ny * 127, nz * 127, 0)
      t.mid.push(cx, low, cz)
      t.shade.push(s)
      return t.shade.length - 1
    }
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n
      const x0 = ring[2 * k], z0 = ring[2 * k + 1], x1 = ring[2 * j], z1 = ring[2 * j + 1]
      const L = Math.hypot(x1 - x0, z1 - z0) || 1
      const nx = (z1 - z0) / L, nz = -(x1 - x0) / L
      const a = v(x0, low - 1, z0, nx, 0, nz, 0.72), b = v(x1, low - 1, z1, nx, 0, nz, 0.72), c = v(x0, top, z0, nx, 0, nz, 0.97), d = v(x1, top, z1, nx, 0, nz, 0.97)
      t.idx.push(a, c, b, b, c, d)
    }
    const s0 = t.shade.length
    for (let k = 0; k < n; k++) v(ring[2 * k], top, ring[2 * k + 1], 0, 1, 0, 1)
    const tri = earcut(ring)
    for (let k = 0; k < tri.length; k += 3) {
      const [a, b, c] = [tri[k], tri[k + 1], tri[k + 2]]
      const up = (ring[2 * b + 1] - ring[2 * a + 1]) * (ring[2 * c] - ring[2 * a]) - (ring[2 * b] - ring[2 * a]) * (ring[2 * c + 1] - ring[2 * a + 1])
      t.idx.push(s0 + a, s0 + (up > 0 ? b : c), s0 + (up > 0 ? c : b))
    }
  }
  const sink = /* glsl */ `
    float sk = revealAt(aMid.xz);
    transformed.y = mix(transformed.y, aMid.y + 1.5 + (transformed.y - aMid.y) * .02, sk);`
  const mat = surface(new THREE.MeshLambertMaterial({ color: DAY.building }), {
    vertexHead: 'attribute vec3 aMid; attribute float aShade; varying float vS;',
    vertex: sink + 'vS = aShade;',
    head: 'varying float vS;',
    day: 'diffuseColor.rgb *= vS;',
    under: glsl(NIGHT.building),
  })
  const group = new THREE.Group()
  for (const t of tiles) {
    if (!t.idx.length) continue
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(t.pos, 3))
    g.setAttribute('normal', new THREE.BufferAttribute(Int8Array.from(t.nor), 4, true))
    g.setAttribute('aMid', new THREE.Float32BufferAttribute(t.mid, 3))
    g.setAttribute('aShade', new THREE.Float32BufferAttribute(t.shade, 1))
    g.setIndex(t.shade.length > 65535 ? new THREE.Uint32BufferAttribute(t.idx, 1) : new THREE.Uint16BufferAttribute(t.idx, 1))
    const m = new THREE.Mesh(g, mat)
    m.castShadow = m.receiveShadow = true
    group.add(m)
  }
  return group
}

/** Streets as thin ribbons laid on the ground. */
export function buildStreets(city: City, terrain: Terrain): THREE.Mesh {
  const { streets: S, meta: { bias } } = city
  const pos: number[] = [], idx: number[] = []
  for (let i = 0; i < S.length; ) {
    const n = S[i++], half = S[i++] / 20 + 0.6
    const raw: [number, number][] = []
    for (let k = 0; k < n; k++) raw.push([S[i++] / 4 + bias.x, S[i++] / 4 + bias.z])
    const pts: [number, number][] = [raw[0]]
    for (let k = 1; k < raw.length; k++) {
      const [ax, az] = raw[k - 1], [bx, bz] = raw[k]
      const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 30))
      for (let s = 1; s <= m; s++) pts.push([ax + ((bx - ax) * s) / m, az + ((bz - az) * s) / m])
    }
    pts.forEach(([x, z], k) => {
      const [ax, az] = pts[Math.max(0, k - 1)], [bx, bz] = pts[Math.min(pts.length - 1, k + 1)]
      const L = Math.hypot(bx - ax, bz - az) || 1
      const ox = (-(bz - az) / L) * half, oz = ((bx - ax) / L) * half
      const v = pos.length / 3
      pos.push(x + ox, terrain.at(x + ox, z + oz) + 1.1, z + oz, x - ox, terrain.at(x - ox, z - oz) + 1.1, z - oz)
      if (k) idx.push(v - 2, v, v - 1, v - 1, v, v + 1)
    })
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  const up = new Int8Array((pos.length / 3) * 4)
  for (let k = 1; k < up.length; k += 4) up[k] = 127
  g.setAttribute('normal', new THREE.BufferAttribute(up, 4, true))
  g.setIndex(idx)
  const mat = surface(new THREE.MeshLambertMaterial({ color: DAY.street, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { under: glsl(NIGHT.street) })
  const mesh = new THREE.Mesh(g, mat)
  mesh.receiveShadow = true
  return mesh
}

/** Woods as small rounded trees, scattered inside mapped forest and park. */
export function buildTrees(city: City, terrain: Terrain): THREE.InstancedMesh {
  const { areas, box } = city.meta
  const spots: number[] = []
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (const a of areas) {
    if (a.k === 'water') continue
    const r = a.r[0]
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
    for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]) }
    const tries = Math.min(9000, ((x1 - x0) * (z1 - z0)) / (a.k === 'wood' ? 700 : 3800))
    for (let t = 0; t < tries && spots.length < 3 * 26000; t++) {
      const x = x0 + rnd() * (x1 - x0), z = z0 + rnd() * (z1 - z0)
      if (x < box.x0 + 15 || x > box.x1 - 15 || z < box.z0 + 15 || z > box.z1 - 15) continue
      let inside = false
      for (const q of a.r) for (let i = 0, j = q.length - 2; i < q.length; j = i, i += 2) if (q[i + 1] > z !== q[j + 1] > z && x < ((q[j] - q[i]) * (z - q[i + 1])) / (q[j + 1] - q[i + 1]) + q[i]) inside = !inside
      if (inside) spots.push(x, z, 0.7 + rnd() * 0.8)
    }
  }
  const geo = new THREE.IcosahedronGeometry(7, 0)
  const mat = surface(new THREE.MeshLambertMaterial({ color: '#a3ae93', flatShading: true }), {
    vertex: /* glsl */ `
      vec4 at = instanceMatrix * vec4(0., 0., 0., 1.);
      transformed *= 1. - revealAt(at.xz);`,
    under: glsl(NIGHT.ground),
  })
  // Reveal needs world positions, and instances carry theirs in the matrix.
  const base = mat.onBeforeCompile
  mat.customProgramCacheKey = () => 'trees'
  mat.onBeforeCompile = (s, r) => { base(s, r); s.vertexShader = s.vertexShader.replace('vW = transformed;', 'vW = (instanceMatrix * vec4(transformed, 1.)).xyz;') }
  const mesh = new THREE.InstancedMesh(geo, mat, spots.length / 3)
  const m = new THREE.Matrix4()
  for (let i = 0; i < spots.length; i += 3) {
    const [x, z, s] = [spots[i], spots[i + 1], spots[i + 2]]
    m.makeScale(s, s * 1.25, s).setPosition(x, terrain.at(x, z) + 6 * s, z)
    mesh.setMatrixAt(i / 3, m)
  }
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}
