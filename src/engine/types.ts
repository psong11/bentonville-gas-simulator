/** Everything inside the engine is SI: Pa (absolute), m, standard m³/s. */

export type Material = 'steel' | 'pe'
export type RoadClass = 'arterial' | 'collector' | 'local'
export type FloodZone = '100yr' | '500yr' | null

export interface NetNode {
  /** Metres east of the model origin. */
  x: number
  /** Metres south of the model origin (matches three.js z). */
  z: number
  street: string
  /** Customers (address points) served from here. */
  meters: number
  /** Gas use that doesn't depend on weather, std m³/h. */
  base: number
  /** Extra gas per °F below 65, std m³/h: homes and large buildings. */
  heatHome: number
  heatLarge: number
}

export interface NetPipe {
  a: number
  b: number
  length: number
  /** Inside diameter, m. */
  d: number
  /** Nominal size, inches. */
  nominal: number
  material: Material
  year: number
  street: string
  road: RoadClass
  flood: FloodZone
  /** Vehicles per day on the nearest counted road, 0 if unknown. */
  adt: number
  /** Flat [x0,z0,x1,z1,...] from a to b, metres. */
  path: number[]
}

export interface Gate {
  node: number
  name: string
}

export interface Network {
  nodes: NetNode[]
  pipes: NetPipe[]
  gates: Gate[]
}

export interface Leak {
  node: number
  /** Hole diameter, m. */
  hole: number
}

export interface Conditions {
  /** Outside temperature, °F. */
  tempF: number
  /** Local hour, 0–24. */
  hour: number
}

export interface State {
  /** Absolute pressure at each node, Pa. */
  p: Float64Array
  /** Flow in each pipe, a→b positive, std m³/s. */
  q: Float64Array
  /** Delivered demand at each node, std m³/s. */
  served: Float64Array
  /** Demand asked for at each node, std m³/s. */
  asked: Float64Array
  /** Gas escaping through each leak, std m³/s. */
  leak: Float64Array
  /** Supply from each gate, std m³/s. */
  gate: Float64Array
  iterations: number
  /** Worst mass-balance error at any junction, std m³/s. */
  residual: number
  converged: boolean
}
