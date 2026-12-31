import * as THREE from 'three'
import type { Network } from '../engine/types.ts'
import { REVEAL_GLSL, reveal } from './shared.ts'
import type { Terrain } from './terrain.ts'

const COLS = 256

/**
 * Every gas main, drawn as screen-space ribbons in one call. Per-main numbers
 * live in a small texture, so a new solve only uploads a few kilobytes.
 */
export class Mains {
  readonly mesh: THREE.Mesh
  private geo = new THREE.InstancedBufferGeometry()
  private mat: THREE.ShaderMaterial
  private tex!: THREE.DataTexture
  private data!: Float32Array
  /** Smoothed display values per main: [valueA, valueB, speed, dim]. */
  private want!: Float32Array
  private have!: Float32Array
  private drift!: Float32Array
  private count = 0
  private terrain: Terrain
  highlight: number[] = []

  constructor(terrain: Terrain) {
    this.terrain = terrain
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0], 3))
    this.geo.setIndex([0, 1, 2, 2, 1, 3])
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        ...reveal,
        uData: { value: null },
        uRamp: { value: null },
        uRes: { value: new THREE.Vector2(1, 1) },
        uZoom: { value: 1 },
        uFlow: { value: 1 },
        uShow: { value: 1 },
      },
      vertexShader: /* glsl */ `
        ${REVEAL_GLSL}
        attribute vec3 iA; attribute vec3 iB; attribute vec4 iInfo; // main, sA, sB, size
        uniform sampler2D uData; uniform vec2 uRes; uniform float uZoom;
        varying vec2 vP; varying float vL; varying float vR; varying float vS; varying float vVal; varying float vDim; varying float vHot; varying float vDrift; varying float vSpeed; varying vec2 vXZ;
        vec4 row(float r) { int i = int(iInfo.x + .5); return texelFetch(uData, ivec2(i % ${COLS}, (i / ${COLS}) * 2 + int(r)), 0); }
        void main() {
          vec4 d0 = row(0.), d1 = row(1.);
          vec4 a = projectionMatrix * modelViewMatrix * vec4(iA, 1.);
          vec4 b = projectionMatrix * modelViewMatrix * vec4(iB, 1.);
          // Keep segments that cross the camera plane from flipping.
          float near = .5;
          if (a.w < near && b.w < near) { gl_Position = vec4(2., 2., 2., 1.); return; }
          if (a.w < near) a = mix(a, b, (near - a.w) / (b.w - a.w));
          if (b.w < near) b = mix(b, a, (near - b.w) / (a.w - b.w));
          vec2 sa = a.xy / a.w * uRes * .5, sb = b.xy / b.w * uRes * .5;
          vec2 dir = sb - sa; float L = length(dir); dir = L > 1e-4 ? dir / L : vec2(1., 0.);
          vHot = d1.y;
          float r = (.55 + iInfo.w * .22) * uZoom * (1. + vHot * .9);
          float pad = r * 3.2 + 1.;
          float t = position.x;
          vec2 at = mix(sa - dir * pad, sb + dir * pad, t) + vec2(-dir.y, dir.x) * position.y * pad;
          vec4 c = mix(a, b, t);
          gl_Position = vec4(at / (uRes * .5) * c.w, c.z, c.w);
          vP = vec2(mix(-pad, L + pad, t), position.y * pad);
          vL = L; vR = r;
          float s = clamp(mix(-pad, L + pad, t) / max(L, 1e-4), 0., 1.);
          float along = mix(iInfo.y, iInfo.z, s);
          vS = along; vDrift = d1.x; vSpeed = d0.z; vDim = d0.w;
          vVal = mix(d0.x, d0.y, along / max(d1.z, 1.));
          vXZ = mix(iA.xz, iB.xz, s);
        }`,
      fragmentShader: /* glsl */ `
        ${REVEAL_GLSL}
        uniform sampler2D uRamp; uniform float uFlow; uniform float uShow; uniform float uZoom;
        varying vec2 vP; varying float vL; varying float vR; varying float vS; varying float vVal; varying float vDim; varying float vHot; varying float vDrift; varying float vSpeed; varying vec2 vXZ;
        void main() {
          // Faded mains would show beads where round caps overlap, so square them off.
          if (vDim < .97 && (vP.x < 0. || vP.x > vL)) discard;
          float d = length(vec2(vP.x - clamp(vP.x, 0., vL), vP.y));
          float core = 1. - smoothstep(vR - .7, vR + .7, d);
          float halo = exp(-pow(d / (vR * 1.7), 2.)) * .3;
          vec3 c = texture2D(uRamp, vec2(clamp(vVal, .002, .998), .5)).rgb;
          // Pulses drift downstream; spacing and pace are for the eye, direction is real.
          float gap = 210.;
          float ph = fract((vS - vDrift) / gap);
          if (vSpeed < 0.) ph = 1. - ph;
          float pulse = smoothstep(.0, .5, ph) * smoothstep(1., .82, ph) * smoothstep(.02, .25, abs(vSpeed)) * uFlow;
          c = mix(c * mix(.78, 1., vDim), vec3(1.), pulse * .4 * core);
          c = mix(c, vec3(1.), vHot * .8 * core);
          float shown = revealAt(vXZ) * uShow;
          float alpha = (core + halo * (1. - core) * (.6 + vHot * 2.)) * shown * mix(.32, 1., vDim);
          if (alpha < .004) discard;
          gl_FragColor = vec4(c, alpha);
          #include <colorspace_fragment>
        }`,
    })
    this.mesh = new THREE.Mesh(this.geo, this.mat)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 5
  }

  setNetwork(net: Network) {
    const A: number[] = [], B: number[] = [], I: number[] = []
    const y = (x: number, z: number) => this.terrain.at(x, z) + 3
    net.pipes.forEach((p, e) => {
      let s = 0
      for (let i = 2; i < p.path.length; i += 2) {
        const [x0, z0, x1, z1] = p.path.slice(i - 2, i + 2)
        const L = Math.hypot(x1 - x0, z1 - z0), k = Math.max(1, Math.ceil(L / 90))
        for (let j = 0; j < k; j++) {
          const u = j / k, w = (j + 1) / k
          const ax = x0 + (x1 - x0) * u, az = z0 + (z1 - z0) * u, bx = x0 + (x1 - x0) * w, bz = z0 + (z1 - z0) * w
          A.push(ax, y(ax, az), az)
          B.push(bx, y(bx, bz), bz)
          I.push(e, s + L * u, s + L * w, p.nominal)
        }
        s += L
      }
    })
    this.geo.setAttribute('iA', new THREE.InstancedBufferAttribute(new Float32Array(A), 3))
    this.geo.setAttribute('iB', new THREE.InstancedBufferAttribute(new Float32Array(B), 3))
    this.geo.setAttribute('iInfo', new THREE.InstancedBufferAttribute(new Float32Array(I), 4))
    this.geo.instanceCount = I.length / 4
    const old = this.have
    const oldCount = this.count
    this.count = net.pipes.length
    const rows = Math.ceil(this.count / COLS) * 2
    this.data = new Float32Array(COLS * rows * 4)
    this.tex?.dispose()
    this.tex = new THREE.DataTexture(this.data, COLS, rows, THREE.RGBAFormat, THREE.FloatType)
    this.mat.uniforms.uData.value = this.tex
    this.want = new Float32Array(this.count * 4)
    this.have = new Float32Array(this.count * 4)
    if (old) this.have.set(old.subarray(0, Math.min(old.length, this.have.length)))
    for (let e = oldCount; e < this.count; e++) this.have[4 * e + 3] = 1
    const d = this.drift
    this.drift = new Float32Array(this.count)
    if (d) this.drift.set(d.subarray(0, Math.min(d.length, this.count)))
    net.pipes.forEach((p, e) => { this.data[this.cell(e, 1) + 2] = p.length })
  }

  private cell(e: number, r: number) { return ((Math.floor(e / COLS) * 2 + r) * COLS + (e % COLS)) * 4 }

  /** Per main: colour value at each end (0–1), flow speed in m/s (a→b positive), brightness 0–1. */
  setValues(fn: (e: number) => [number, number, number, number], instant = false) {
    for (let e = 0; e < this.count; e++) this.want.set(fn(e), 4 * e)
    if (instant) this.have.set(this.want)
  }

  setRamp(stops: [number, string][]) {
    const N = 256
    const px = new Uint8Array(N * 4)
    const cols = stops.map(([t, c]) => [t, new THREE.Color().setStyle(c, THREE.LinearSRGBColorSpace)] as const)
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1)
      let k = 0
      while (k < cols.length - 2 && t > cols[k + 1][0]) k++
      const [t0, a] = cols[k], [t1, b] = cols[k + 1]
      const c = a.clone().lerp(b, Math.min(1, Math.max(0, (t - t0) / (t1 - t0 || 1))))
      px.set([c.r * 255, c.g * 255, c.b * 255, 255], i * 4)
    }
    const t = new THREE.DataTexture(px, N, 1)
    t.colorSpace = THREE.SRGBColorSpace
    t.magFilter = t.minFilter = THREE.LinearFilter
    t.needsUpdate = true
    ;(this.mat.uniforms.uRamp.value as THREE.Texture | null)?.dispose()
    this.mat.uniforms.uRamp.value = t
  }

  frame(dt: number, zoom: number, res: THREE.Vector2, still: boolean) {
    const k = 1 - Math.exp(-dt * 7)
    const { want, have, data, drift } = this
    for (let e = 0; e < this.count; e++) {
      for (let j = 0; j < 4; j++) have[4 * e + j] += (want[4 * e + j] - have[4 * e + j]) * k
      const v = have[4 * e + 2]
      if (!still) drift[e] = (drift[e] + Math.sign(v) * Math.min(260, 40 * Math.sqrt(Math.abs(v))) * dt) % 2100
      const c0 = this.cell(e, 0), c1 = this.cell(e, 1)
      data[c0] = have[4 * e]
      data[c0 + 1] = have[4 * e + 1]
      data[c0 + 2] = v
      data[c0 + 3] = have[4 * e + 3]
      data[c1] = drift[e]
      data[c1 + 1] *= Math.exp(-dt * 12)
    }
    for (const e of this.highlight) if (e < this.count) data[this.cell(e, 1) + 1] = 1
    this.tex.needsUpdate = true
    this.mat.uniforms.uZoom.value = zoom
    this.mat.uniforms.uRes.value.copy(res)
    this.mat.uniforms.uFlow.value = still ? 0 : 1
  }
}
