import * as THREE from 'three'
import type { City } from '../city.ts'
import { DAY, glsl, NIGHT, surface } from './shared.ts'
import type { Terrain } from './terrain.ts'
import { RELIEF } from './terrain.ts'

/** Paints water, woods and flood zones into one texture: R water, G green, B flood. */
function paintMask(city: City): THREE.CanvasTexture {
  const { box, areas, creeks, flood } = city.meta
  const W = 4096, H = Math.round((W * (box.z1 - box.z0)) / (box.x1 - box.x0))
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  g.fillStyle = '#000'
  g.fillRect(0, 0, W, H)
  g.globalCompositeOperation = 'lighter'
  const sx = W / (box.x1 - box.x0), sz = H / (box.z1 - box.z0)
  const trace = (r: number[]) => { for (let i = 0; i < r.length; i += 2) g[i ? 'lineTo' : 'moveTo']((r[i] - box.x0) * sx, (r[i + 1] - box.z0) * sz) }
  const fill = (rings: number[][], style: string) => {
    g.beginPath()
    for (const r of rings) { trace(r); g.closePath() }
    g.fillStyle = style
    g.fill('evenodd')
  }
  for (const a of areas) fill(a.r, a.k === 'water' ? '#f00' : a.k === 'wood' ? '#0c0' : '#070')
  g.strokeStyle = '#a00'
  g.lineWidth = 7 * sx
  for (const r of creeks) { g.beginPath(); trace(r); g.stroke() }
  for (const r of flood) fill(r, '#00f')
  const t = new THREE.CanvasTexture(c)
  t.flipY = false
  t.anisotropy = 8
  t.colorSpace = THREE.NoColorSpace
  return t
}

export function buildGround(city: City, terrain: Terrain) {
  const { box, terrain: { w, h } } = city.meta
  const pos = new Float32Array(w * h * 3), uv = new Float32Array(w * h * 2)
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const k = j * w + i
      pos[k * 3] = box.x0 + ((box.x1 - box.x0) * i) / (w - 1)
      pos[k * 3 + 1] = (city.heights[k] / 100) * RELIEF
      pos[k * 3 + 2] = box.z0 + ((box.z1 - box.z0) * j) / (h - 1)
      uv[k * 2] = i / (w - 1)
      uv[k * 2 + 1] = j / (h - 1)
    }
  const idx = new Uint32Array((w - 1) * (h - 1) * 6)
  let p = 0
  for (let j = 0; j < h - 1; j++)
    for (let i = 0; i < w - 1; i++) {
      const a = j * w + i, b = a + 1, c = a + w, d = c + 1
      idx.set([a, c, b, b, c, d], p)
      p += 6
    }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  geo.setIndex(new THREE.BufferAttribute(idx, 1))
  geo.computeVertexNormals()
  const floodOn = { value: 0 }
  const mat = surface(new THREE.MeshLambertMaterial({ color: DAY.ground }), {
    uniforms: { uMask: { value: paintMask(city) }, uFlood: floodOn },
    vertexHead: 'varying vec2 vM;',
    vertex: 'vM = uv;',
    head: `uniform sampler2D uMask; uniform float uFlood; varying vec2 vM;
      vec3 underGround(vec3 w, vec3 m) {
        float e = w.y / ${(RELIEF * 6).toFixed(1)};
        float f = abs(fract(e - .5) - .5) / fwidth(e);
        float line = (1. - min(f, 1.)) * smoothstep(.9, .2, fwidth(e));
        vec3 c = mix(${glsl(NIGHT.ground)}, ${glsl(NIGHT.water)}, m.r);
        c = mix(c, ${glsl(NIGHT.line)}, line * .75);
        return mix(c, ${glsl('#1d5f86')}, m.b * uFlood * .55);
      }`,
    day: `vec3 mk = texture2D(uMask, vM).rgb;
      diffuseColor.rgb = mix(diffuseColor.rgb, ${glsl(DAY.wood)}, min(1., mk.g * 1.1));
      diffuseColor.rgb = mix(diffuseColor.rgb, ${glsl(DAY.water)}, mk.r);`,
    under: 'underGround(vW, texture2D(uMask, vM).rgb)',
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.receiveShadow = true

  // Cut sides of the slab: topsoil, clay, limestone.
  const depth = 260
  const rim: [number, number][] = []
  const N = 160
  for (let i = 0; i < N; i++) rim.push([box.x0 + ((box.x1 - box.x0) * i) / N, box.z1])
  for (let i = 0; i < N; i++) rim.push([box.x1, box.z1 - ((box.z1 - box.z0) * i) / N])
  for (let i = 0; i < N; i++) rim.push([box.x1 - ((box.x1 - box.x0) * i) / N, box.z0])
  for (let i = 0; i <= N; i++) rim.push([box.x0, box.z0 + ((box.z1 - box.z0) * i) / N])
  const sp: number[] = [], sd: number[] = [], si: number[] = []
  rim.forEach(([x, z], i) => {
    const y = terrain.at(x, z)
    sp.push(x, y, z, x, -depth, z)
    sd.push(0, y + depth)
    if (i) { const a = 2 * i - 2; si.push(a, a + 1, a + 2, a + 2, a + 1, a + 3) }
  })
  const side = new THREE.BufferGeometry()
  side.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3))
  side.setAttribute('aDepth', new THREE.Float32BufferAttribute(sd, 1))
  side.setIndex(si)
  side.computeVertexNormals()
  const strata = `strata(vD, vW)`
  const sideMat = surface(new THREE.MeshLambertMaterial({ color: '#fff', side: THREE.DoubleSide }), {
    vertexHead: 'attribute float aDepth; varying float vD;',
    vertex: 'vD = aDepth;',
    head: `varying float vD;
      vec3 strata(float d, vec3 w) {
        float n = sin((w.x + w.z) * .004) * 9. + sin((w.x - w.z) * .011) * 4.;
        vec3 c = ${glsl('#7d7565')};
        c = mix(c, ${glsl('#a08f74')}, smoothstep(14., 18., d + n * .4));
        c = mix(c, ${glsl('#b8a88c')}, smoothstep(88., 94., d + n));
        c = mix(c, ${glsl('#c6bda9')}, smoothstep(170., 178., d + n * 1.6));
        return c;
      }`,
    day: `diffuseColor.rgb = ${strata};`,
    under: `${strata} * .16`,
  })
  const group = new THREE.Group()
  group.add(mesh, new THREE.Mesh(side, sideMat))
  return { group, mesh, floodOn }
}
