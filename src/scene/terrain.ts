import type { City } from '../city.ts'

/** Bentonville's relief is ~130 m over 15 km; stretch it so the hills read at model scale. */
export const RELIEF = 2.4

export class Terrain {
  private readonly city: City
  constructor(city: City) { this.city = city }

  /** Ground height in scene units (metres, stretched). */
  at(x: number, z: number): number {
    const { box, terrain: { w, h } } = this.city.meta
    const u = Math.min(w - 1.0001, Math.max(0, ((x - box.x0) / (box.x1 - box.x0)) * (w - 1)))
    const v = Math.min(h - 1.0001, Math.max(0, ((z - box.z0) / (box.z1 - box.z0)) * (h - 1)))
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j
    const H = this.city.heights
    const h00 = H[j * w + i], h10 = H[j * w + i + 1], h01 = H[(j + 1) * w + i], h11 = H[(j + 1) * w + i + 1]
    // Match the mesh's own triangles so nothing sinks into the ground.
    const y = a + b <= 1 ? h00 + a * (h10 - h00) + b * (h01 - h00) : h11 + (1 - a) * (h01 - h11) + (1 - b) * (h10 - h11)
    return (y / 100) * RELIEF
  }
}
