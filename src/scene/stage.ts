import * as THREE from 'three'
import type { City } from '../city.ts'
import type { Network } from '../engine/types.ts'
import { buildBuildings, buildStreets, buildTrees } from './built.ts'
import { buildGround } from './ground.ts'
import { Mains } from './mains.ts'
import { Plume } from './plume.ts'
import { Rig } from './rig.ts'
import { DAY, NIGHT, reveal } from './shared.ts'
import { Terrain } from './terrain.ts'

export interface Flag {
  id: string
  x: number
  z: number
  kind: 'place' | 'gate' | 'strike' | 'gauge' | 'ideal' | 'low'
  text?: string
  sub?: string
}
export interface Pick { pipe: number; t: number; x: number; z: number; node: number }

const FULL = 19_000

export class Stage {
  readonly rig = new Rig()
  readonly terrain: Terrain
  readonly mains: Mains
  readonly plume: Plume
  onHover: (p: Pick | null, at: { x: number; y: number }) => void = () => {}
  onClick: (p: Pick | null) => void = () => {}
  /** The lab owns the wheel and drag; the story leaves them to the page. */
  free = false
  picking = false
  still = matchMedia('(prefers-reduced-motion: reduce)').matches

  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private sun = new THREE.DirectionalLight('#fff0d8', 3.7)
  private sky = new THREE.HemisphereLight('#e6eef5', '#a9a69c', 1.35)
  private ground: ReturnType<typeof buildGround>
  private flagsEl: HTMLElement
  private flags = new Map<string, { flag: Flag; el: HTMLElement; y: number }>()
  private net: Network
  private grid = new Map<string, number[]>()
  private radiusGoal = 0
  private raf = 0
  private last = 0
  private shadowAt = { x: 1e9, z: 0, d: 0 }
  private size = new THREE.Vector2()
  private bg = new THREE.Color()
  private resize: ResizeObserver

  constructor(city: City, private canvas: HTMLCanvasElement, flagsEl: HTMLElement) {
    this.flagsEl = flagsEl
    this.net = city.net
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.shadowMap.autoUpdate = false
    this.terrain = new Terrain(city)
    this.rig.groundAt = (x, z) => this.terrain.at(x, z)
    this.rig.bounds = city.meta.box
    this.ground = buildGround(city, this.terrain)
    this.mains = new Mains(this.terrain)
    this.plume = new Plume(this.terrain)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(4096, 4096)
    this.sun.shadow.bias = -0.0006
    this.sun.shadow.normalBias = 3
    this.scene.add(this.sun, this.sun.target, this.sky, this.ground.group, buildStreets(city, this.terrain), buildBuildings(city, this.terrain), buildTrees(city, this.terrain), this.mains.mesh, this.plume.points)
    this.scene.background = this.bg
    this.setNetwork(city.net)
    this.bind()
    this.resize = new ResizeObserver(() => this.fit())
    this.resize.observe(canvas)
    this.fit()
    this.raf = requestAnimationFrame(this.tick)
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.resize.disconnect()
    this.renderer.dispose()
  }

  private fit() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight
    if (!w || !h) return
    this.size.set(w, h)
    this.renderer.setSize(w, h, false)
  }

  setNetwork(net: Network) {
    this.net = net
    this.mains.setNetwork(net)
    this.grid.clear()
    net.pipes.forEach((p, e) => {
      const cells = new Set<string>()
      for (let i = 2; i < p.path.length; i += 2) {
        const L = Math.hypot(p.path[i] - p.path[i - 2], p.path[i + 1] - p.path[i - 1]), k = Math.max(1, Math.ceil(L / 100))
        for (let j = 0; j <= k; j++) cells.add(`${Math.floor((p.path[i - 2] + ((p.path[i] - p.path[i - 2]) * j) / k) / 200)},${Math.floor((p.path[i - 1] + ((p.path[i + 1] - p.path[i - 1]) * j) / k) / 200)}`)
      }
      for (const c of cells) this.grid.set(c, [...(this.grid.get(c) ?? []), e])
    })
  }

  /** Peel the ground back from a point, or lay it down again. */
  peel(open: boolean, at?: [number, number], instant = false) {
    if (open && at && reveal.uRadius.value < 5) reveal.uCenter.value.set(...at)
    this.radiusGoal = open ? FULL : 0
    if (instant || this.still) reveal.uRadius.value = this.radiusGoal
  }
  flood(on: boolean) { this.ground.floodOn.value = on ? 1 : 0 }

  setFlags(list: Flag[]) {
    const keep = new Set(list.map((f) => f.id))
    for (const [id, f] of this.flags) if (!keep.has(id)) { f.el.remove(); this.flags.delete(id) }
    for (const flag of list) {
      let f = this.flags.get(flag.id)
      if (!f) {
        const el = document.createElement('div')
        this.flagsEl.append(el)
        f = { flag, el, y: 0 }
        this.flags.set(flag.id, f)
      }
      f.flag = flag
      f.y = this.terrain.at(flag.x, flag.z)
      f.el.className = `flag flag-${flag.kind}`
      f.el.replaceChildren()
      const sign = document.createElement('div')
      f.el.append(sign)
      if (flag.text) {
        const b = document.createElement('b')
        b.textContent = flag.text
        sign.append(b)
      }
      if (flag.sub) {
        const s = document.createElement('span')
        s.textContent = flag.sub
        sign.append(s)
      }
    }
  }

  // ---------------------------------------------------------------- frame --
  private tick = (t: number) => {
    this.raf = requestAnimationFrame(this.tick)
    const dt = Math.min(0.05, (t - this.last) / 1000 || 0.016)
    this.last = t
    reveal.uTime.value = t / 1000
    const { x: w, y: h } = this.size
    if (!w) return
    const r = reveal.uRadius
    if (r.value !== this.radiusGoal) {
      const speed = 900 + r.value * 1.15
      r.value = this.radiusGoal > r.value ? Math.min(this.radiusGoal, r.value + speed * dt) : Math.max(this.radiusGoal, r.value - (speed + 2500) * dt)
    }
    this.rig.frame(dt, w, h)
    const dark = Math.min(1, r.value / 6000)
    this.bg.copy(DAY.sky).lerp(NIGHT.sky, dark * dark * (3 - 2 * dark))
    reveal.uHaze.value.copy(this.bg)
    const far = this.rig.reach
    reveal.uHazeAt.value.set(far * 1.15, far * 2.6 + 2500)
    this.light()
    const zoom = Math.min(2.6, Math.max(0.85, Math.pow(7000 / this.rig.reach, 0.42)))
    this.mains.mesh.visible = r.value > 1
    this.mains.frame(dt, zoom, this.size, this.still)
    this.plume.frame(dt, h)
    this.renderer.render(this.scene, this.rig.camera)
    this.placeFlags(w, h)
  }

  /** A low December-morning sun. The shadow map follows the camera and redraws only when it has moved. */
  private light() {
    const { x, z } = this.rig.now, dist = this.rig.reach
    const s = this.shadowAt
    if (Math.hypot(x - s.x, z - s.z) < dist * 0.06 && Math.abs(dist - s.d) < s.d * 0.08) return
    this.shadowAt = { x, z, d: dist }
    const y = this.terrain.at(x, z), span = Math.min(8500, dist * 0.85)
    this.sun.target.position.set(x, y, z)
    this.sun.position.set(x + 10_000, y + 5200, z + 2600)
    this.sun.target.updateMatrixWorld()
    const c = this.sun.shadow.camera
    c.left = c.bottom = -span
    c.right = c.top = span
    c.near = 500
    c.far = 26_000
    c.updateProjectionMatrix()
    this.renderer.shadowMap.needsUpdate = true
  }

  private v = new THREE.Vector3()
  private placeFlags(w: number, h: number) {
    const revealR = reveal.uRadius.value
    for (const { flag, el, y } of this.flags.values()) {
      this.v.set(flag.x, y + 2, flag.z).project(this.rig.camera)
      const vis = this.v.z < 1 && Math.abs(this.v.x) < 1.1 && Math.abs(this.v.y) < 1.1
      const under = flag.kind !== 'place'
      const d = Math.hypot(flag.x - reveal.uCenter.value.x, flag.z - reveal.uCenter.value.y)
      el.style.opacity = vis && (!under || d < revealR) ? '1' : '0'
      if (vis) el.style.transform = `translate(${(((this.v.x + 1) / 2) * w).toFixed(1)}px, ${(((1 - this.v.y) / 2) * h).toFixed(1)}px)`
    }
  }

  // -------------------------------------------------------------- pointer --
  private groundUnder(cx: number, cy: number): [number, number] | null {
    const r = this.canvas.getBoundingClientRect()
    this.v.set(((cx - r.left) / r.width) * 2 - 1, 1 - ((cy - r.top) / r.height) * 2, 0.5).unproject(this.rig.camera)
    const o = this.rig.camera.position, d = this.v.sub(o).normalize()
    if (d.y > -0.02) return null
    let y = 100, x = 0, z = 0
    for (let i = 0; i < 6; i++) {
      const t = (y - o.y) / d.y
      x = o.x + d.x * t
      z = o.z + d.z * t
      y = this.terrain.at(x, z)
    }
    return [x, z]
  }

  pick(cx: number, cy: number): Pick | null {
    const g = this.groundUnder(cx, cy)
    if (!g) return null
    const [x, z] = g
    const reach = Math.min(420, Math.max(14, this.rig.reach * 0.018))
    const R = Math.ceil(reach / 200)
    let best: Pick | null = null, bd = reach
    const gx = Math.floor(x / 200), gz = Math.floor(z / 200)
    const seen = new Set<number>()
    for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) for (const e of this.grid.get(`${gx + i},${gz + j}`) ?? []) {
      if (seen.has(e)) continue
      seen.add(e)
      const P = this.net.pipes[e].path
      let run = 0
      for (let k = 2; k < P.length; k += 2) {
        const ax = P[k - 2], az = P[k - 1], dx = P[k] - ax, dz = P[k + 1] - az, L2 = dx * dx + dz * dz || 1, L = Math.sqrt(L2)
        const u = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / L2))
        const d = Math.hypot(x - ax - u * dx, z - az - u * dz)
        if (d < bd) { bd = d; best = { pipe: e, t: run + u * L, x: ax + u * dx, z: az + u * dz, node: -1 } }
        run += L
      }
    }
    if (best) {
      const p = this.net.pipes[best.pipe]
      best.t = Math.min(1, best.t / p.length)
      best.node = best.t < 0.5 ? p.a : p.b
    }
    return best
  }

  private bind() {
    const c = this.canvas
    const down = new Map<number, { x: number; y: number }>()
    let moved = 0, pinch = 0
    c.addEventListener('pointerdown', (e) => {
      down.set(e.pointerId, { x: e.clientX, y: e.clientY })
      moved = 0
      if (this.free) c.setPointerCapture(e.pointerId)
    })
    c.addEventListener('pointermove', (e) => {
      const p = down.get(e.pointerId)
      if (!p) {
        if (this.picking && e.pointerType === 'mouse') this.onHover(this.pick(e.clientX, e.clientY), { x: e.clientX, y: e.clientY })
        return
      }
      const dx = e.clientX - p.x, dy = e.clientY - p.y
      moved += Math.abs(dx) + Math.abs(dy)
      p.x = e.clientX
      p.y = e.clientY
      if (!this.free) return
      if (down.size === 2) {
        const [a, b] = [...down.values()]
        const d = Math.hypot(a.x - b.x, a.y - b.y)
        if (pinch) this.rig.zoom(pinch / d)
        pinch = d
        this.rig.turn(dx * 0.4, dy * 0.4)
      } else if (e.buttons === 2 || e.shiftKey || e.ctrlKey) this.rig.turn(dx, dy)
      else this.rig.pan(dx, dy, this.size.y)
    })
    const up = (e: PointerEvent) => {
      const had = down.delete(e.pointerId)
      pinch = 0
      if (had && moved < 6 && e.type === 'pointerup' && this.picking) this.onClick(this.pick(e.clientX, e.clientY))
    }
    c.addEventListener('pointerup', up)
    c.addEventListener('pointercancel', up)
    c.addEventListener('pointerleave', () => this.onHover(null, { x: 0, y: 0 }))
    c.addEventListener('contextmenu', (e) => this.free && e.preventDefault())
    c.addEventListener('wheel', (e) => {
      if (!this.free) return
      e.preventDefault()
      this.rig.zoom(Math.exp(Math.min(120, Math.max(-120, e.deltaY)) * 0.0022))
    }, { passive: false })
  }
}
