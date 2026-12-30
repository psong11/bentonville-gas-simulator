import * as THREE from 'three'
import type { Terrain } from './terrain.ts'

const N = 2600

/** The smell, drawn. An illustration of drift, not a dispersion model, and labelled that way on screen. */
export class Plume {
  readonly points: THREE.Points
  on = false
  private strength = 0
  private mat: THREE.ShaderMaterial

  constructor(terrain: Terrain) {
    const seed = new Float32Array(N * 4), pos = new Float32Array(N * 3)
    for (let i = 0; i < N * 4; i++) seed[i] = Math.random()
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4))
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uT: { value: 0 }, uOn: { value: 0 }, uFrom: { value: new THREE.Vector3() }, uTo: { value: new THREE.Vector2() }, uSize: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec4 aSeed; uniform float uT; uniform vec3 uFrom; uniform vec2 uTo; uniform float uSize; varying float vA;
        void main() {
          float life = fract(aSeed.x + uT * (.028 + .02 * aSeed.y));
          vec2 along = uTo, side = normalize(vec2(-along.y, along.x));
          float spread = 60. + 820. * pow(life, .8);
          float g = (aSeed.z + aSeed.w + fract(aSeed.z * 7.3) - 1.5) * 1.1;
          vec2 p = uFrom.xz + along * life * 1.12 + side * g * spread + 90. * life * vec2(sin(uT * .3 + aSeed.y * 40.), cos(uT * .23 + aSeed.w * 40.));
          vec4 mv = viewMatrix * vec4(p.x, uFrom.y + 25. + 150. * life * aSeed.y, p.y, 1.);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = uSize * (90. + 320. * life) / -mv.z;
          vA = smoothstep(0., .06, life) * pow(1. - life, 1.1);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uOn; varying float vA;
        void main() {
          float d = length(gl_PointCoord - .5) * 2.;
          float a = exp(-d * d * 3.5) * vA * uOn * .17;
          if (a < .002) discard;
          gl_FragColor = vec4(.62, .56, .05, a);
        }`,
    })
    this.points = new THREE.Points(g, this.mat)
    this.points.frustumCulled = false
    this.points.renderOrder = 4
    this.set = (from, to) => {
      this.mat.uniforms.uFrom.value.set(from[0], terrain.at(...from), from[1])
      this.mat.uniforms.uTo.value.set(to[0] - from[0], to[1] - from[1])
    }
  }
  set: (from: [number, number], to: [number, number]) => void

  frame(dt: number, h: number) {
    this.strength += ((this.on ? 1 : 0) - this.strength) * (1 - Math.exp(-dt * 1.6))
    this.points.visible = this.strength > 0.01
    this.mat.uniforms.uT.value += dt
    this.mat.uniforms.uOn.value = this.strength
    this.mat.uniforms.uSize.value = h * devicePixelRatio * 1.3
  }
}
