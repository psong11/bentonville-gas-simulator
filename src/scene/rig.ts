import * as THREE from 'three'

export interface View {
  x: number
  z: number
  /** Metres from the point being looked at. */
  dist: number
  /** Degrees; 0 looks north, 90 looks east. */
  az: number
  /** Degrees above the horizon. */
  tilt: number
}

const rad = Math.PI / 180

/** A crane, not a drone: always aimed at a spot on the ground, always eased. */
export class Rig {
  readonly camera = new THREE.PerspectiveCamera(32, 1, 20, 60_000)
  goal: View = { x: 0, z: 0, dist: 9000, az: 0, tilt: 50 }
  now: View = { ...this.goal }
  /** Seconds to settle. Long for story moves, short under the hand. */
  ease = 1.1
  /** Fraction of the screen covered by text: [left, bottom]. The view recentres in what's left. */
  inset: [number, number] = [0, 0]
  private insetNow: [number, number] = [0, 0]
  bounds = { x0: -1, x1: 1, z0: -1, z1: 1 }
  groundAt: (x: number, z: number) => number = () => 0

  /** Actual camera distance: wide views step back on tall screens so the city still fits. */
  reach = 9000

  jump(v?: View) { if (v) this.goal = { ...v }; this.now = { ...this.goal }; this.insetNow = [...this.inset] }

  fly(v: Partial<View>, ease = 1.1) {
    const g = { ...this.goal, ...v }
    // Take the short way round.
    while (g.az - this.now.az > 180) g.az -= 360
    while (g.az - this.now.az < -180) g.az += 360
    this.goal = g
    this.ease = ease
  }

  frame(dt: number, w: number, h: number) {
    const g = this.goal, n = this.now
    g.dist = Math.min(30_000, Math.max(350, g.dist))
    g.tilt = Math.min(89, Math.max(12, g.tilt))
    g.x = Math.min(this.bounds.x1, Math.max(this.bounds.x0, g.x))
    g.z = Math.min(this.bounds.z1, Math.max(this.bounds.z0, g.z))
    const k = 1 - Math.exp((-dt * 3.4) / this.ease)
    n.x += (g.x - n.x) * k
    n.z += (g.z - n.z) * k
    n.az += (g.az - n.az) * k
    n.tilt += (g.tilt - n.tilt) * k
    n.dist = Math.exp(Math.log(n.dist) + (Math.log(g.dist) - Math.log(n.dist)) * k)
    this.insetNow[0] += (this.inset[0] - this.insetNow[0]) * k
    this.insetNow[1] += (this.inset[1] - this.insetNow[1]) * k
    const y = this.groundAt(n.x, n.z)
    const wide = Math.min(1, Math.max(0, (n.dist - 3000) / 5000))
    const dist = (this.reach = n.dist * (1 + wide * (Math.min(1.9, Math.max(1, (1.05 * h) / w)) - 1)))
    const flat = Math.cos(n.tilt * rad) * dist
    const c = this.camera
    c.position.set(n.x - Math.sin(n.az * rad) * flat, y + Math.sin(n.tilt * rad) * dist, n.z + Math.cos(n.az * rad) * flat)
    c.lookAt(n.x, y, n.z)
    c.aspect = w / h
    c.near = Math.max(5, dist * 0.05)
    c.far = dist * 3 + 24_000
    const [l, b] = this.insetNow
    c.setViewOffset(w, h, (-l * w) / 2, (b * h) / 2, w, h)
    c.updateProjectionMatrix()
    c.updateMatrixWorld()
  }

  /** Drag the ground under the pointer. */
  pan(dx: number, dy: number, h: number) {
    const s = (2 * Math.tan((this.camera.fov / 2) * rad) * this.reach) / h
    const a = this.now.az * rad, up = (dy * s) / Math.max(0.35, Math.sin(this.now.tilt * rad))
    this.goal.x += -dx * s * Math.cos(a) + up * Math.sin(a)
    this.goal.z += -dx * s * Math.sin(a) - up * Math.cos(a)
    this.ease = 0.18
  }
  turn(dx: number, dy: number) { this.goal.az += dx * 0.25; this.goal.tilt += dy * 0.2; this.ease = 0.18 }
  zoom(f: number) { this.goal.dist *= f; this.ease = 0.25 }
}
