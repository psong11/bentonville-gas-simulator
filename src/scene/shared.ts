import * as THREE from 'three'

/** Uniforms every surface shares: where the ground has been peeled back, and how far. */
export const reveal = {
  uCenter: { value: new THREE.Vector2(0, 0) },
  uRadius: { value: 0 },
  uTime: { value: 0 },
  /** Distance haze: colour, and where it starts and finishes. */
  uHaze: { value: new THREE.Color() },
  uHazeAt: { value: new THREE.Vector2(1, 2) },
}

export const REVEAL_GLSL = /* glsl */ `
uniform vec2 uCenter; uniform float uRadius; uniform float uTime; uniform vec3 uHaze; uniform vec2 uHazeAt;
float revealAt(vec2 p) {
  float d = distance(p, uCenter);
  float wob = sin(p.x * .006) * 26. + sin(p.y * .008 + 1.7) * 22.;
  return smoothstep(uRadius + 70., uRadius - 70., d + wob * min(1., uRadius / 1500.));
}
float revealEdge(vec2 p) {
  float r = revealAt(p);
  return 4. * r * (1. - r);
}
`

export const DAY = {
  sky: new THREE.Color('#dfe2df'),
  ground: '#cfd1c8',
  wood: '#a9b39a',
  water: '#93acb6',
  street: '#a3a5a1',
  building: '#f4f3ee',
}
export const NIGHT = {
  sky: new THREE.Color('#0f1214'),
  ground: '#171b1e',
  line: '#2b3236',
  building: '#2c3439',
  street: '#20262a',
  water: '#13232b',
}
export const LOCATE_YELLOW = '#ffd100'

const hex = (c: string) => {
  const k = new THREE.Color(c)
  return `vec3(${k.r.toFixed(4)},${k.g.toFixed(4)},${k.b.toFixed(4)})`
}

/**
 * Lit by day; swapped for a flat underground colour wherever the ground is
 * peeled back. `under` is GLSL returning the underground colour.
 */
export function surface(mat: THREE.MeshLambertMaterial, opts: { vertexHead?: string; vertex?: string; under: string; head?: string; day?: string; uniforms?: Record<string, THREE.IUniform> }) {
  // three.js reuses programs by comparing hook source, and every surface shares this hook.
  mat.customProgramCacheKey = () => [opts.vertexHead, opts.vertex, opts.head, opts.day, opts.under].join('|')
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, reveal, opts.uniforms)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${REVEAL_GLSL}\nvarying vec3 vW;\n${opts.vertexHead ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${opts.vertex ?? ''}\nvW = transformed;`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${REVEAL_GLSL}\nvarying vec3 vW;\n${opts.head ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${opts.day ?? ''}`)
      .replace('#include <opaque_fragment>', /* glsl */ `
        float rv = revealAt(vW.xz);
        vec3 under = ${opts.under};
        outgoingLight = mix(outgoingLight, under, rv);
        outgoingLight = mix(outgoingLight, ${hex(LOCATE_YELLOW)}, revealEdge(vW.xz) * .85 * step(1., uRadius) * (1. - smoothstep(9000., 13000., uRadius)));
        outgoingLight = mix(outgoingLight, uHaze, smoothstep(uHazeAt.x, uHazeAt.y, distance(cameraPosition, vW)) * .96);
        #include <opaque_fragment>`)
  }
  return mat
}
export const glsl = hex
