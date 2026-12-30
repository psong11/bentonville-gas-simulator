import type { Flag, Stage } from '../scene/stage.ts'
import { type App, reset, set } from '../store.ts'

/** The 8-inch main under Walton Boulevard, where it meets J Street. */
export const WALTON = { pipe: 698, t: 0.98 }

interface Chapter { id: string; enter: (st: Stage, s: App) => void }

export const CHAPTERS: Chapter[] = [
  {
    id: 'smell',
    enter: (st, s) => {
      reset()
      st.peel(false)
      st.plume.on = false
      st.rig.fly({ x: s.city.meta.places.square.at[0] + 150, z: 100, dist: 2300, az: -28, tilt: 17 }, 2.2)
    },
  },
  {
    id: 'sensor',
    enter: (st, s) => {
      reset()
      st.peel(false)
      const { jwalton, homeoffice } = s.city.meta.places
      st.plume.set(jwalton.at, [homeoffice.at[0] - 100, homeoffice.at[1] - 300])
      st.plume.on = true
      st.rig.fly({ x: 1300, z: 2500, dist: 6400, az: -14, tilt: 36 }, 2.2)
    },
  },
  {
    id: 'under',
    enter: (st, s) => {
      reset()
      st.plume.on = false
      st.peel(true, s.city.meta.places.jwalton.at)
      st.rig.fly({ x: -700, z: 900, dist: 24_500, az: -8, tilt: 52 }, 2.8)
    },
  },
  {
    id: 'cold',
    enter: (st) => {
      reset({ tempF: 0, hour: 7 })
      st.plume.on = false
      st.peel(true, [0, 0])
      st.rig.fly({ x: -700, z: 700, dist: 25_500, az: 0, tilt: 62 }, 1.8)
    },
  },
  {
    id: 'hit',
    enter: (st) => {
      reset({ strike: { ...WALTON, hole: 2 } })
      st.plume.on = false
      st.peel(true, [0, 0])
      st.rig.fly({ x: 1005, z: 3900, dist: 5200, az: 24, tilt: 42 }, 1.8)
    },
  },
  {
    id: 'hear',
    enter: (st) => {
      reset({ lens: 'hear', allGauges: true, hole: 0 })
      st.plume.on = false
      st.peel(true, [0, 0])
      st.rig.fly({ x: -700, z: 700, dist: 25_500, az: 0, tilt: 66 }, 1.8)
    },
  },
  {
    id: 'place',
    enter: (st) => {
      reset({ lens: 'hear', hole: 2 })
      st.plume.on = false
      st.peel(true, [0, 0])
      st.rig.fly({ x: -700, z: 600, dist: 25_500, az: 0, tilt: 70 }, 1.4)
    },
  },
  {
    id: 'cut',
    enter: (st) => {
      reset({ lens: 'cut', tempF: 0, hour: 7 })
      st.plume.on = false
      st.peel(true, [0, 0])
      st.rig.fly({ x: -1500, z: 2200, dist: 15_000, az: 18, tilt: 52 }, 1.8)
    },
  },
  {
    id: 'yours',
    enter: (st) => {
      reset()
      st.plume.on = false
      st.peel(true, [0, 0])
      st.rig.fly({ x: 200, z: 1400, dist: 9000, az: -35, tilt: 34 }, 2.4)
    },
  },
]

export function storyFlags(s: App): Flag[] {
  const P = s.city.meta.places
  const flag = (k: keyof typeof P, sub?: string): Flag => ({ id: k, kind: 'place', x: P[k].at[0], z: P[k].at[1], text: P[k].name, sub })
  if (s.chapter === 1) return [flag('jwalton', 'odorant went in here'), flag('school', 'evacuated'), flag('homeoffice', 'evacuated')]
  if (s.chapter === 4) return [flag('school'), flag('hospital')]
  return []
}

/** Click a spot on the map to drop a gauge; click one again to lift it. */
export function toggleGauge(s: App, node: number, max: number) {
  if (s.gauges.includes(node)) set({ gauges: s.gauges.filter((g) => g !== node) })
  else if (s.gauges.length < max) set({ gauges: [...s.gauges, node], allGauges: false })
}
