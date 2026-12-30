export const fmt = (n: number) => Math.round(n).toLocaleString('en-US')
export const deg = (t: number) => `${t < 0 ? '−' : ''}${Math.abs(t)}°F`
export const pct = (v: number) => `${Math.round(v * 100)}%`
export const clock = (h: number) => `${((h + 11) % 12) + 1} ${h % 24 < 12 ? 'am' : 'pm'}`
export const HOLE_NAMES = ['¼″', '½″', '1″', '2″', '4″']
const KEEP = new Set(['SW', 'SE', 'NW', 'NE', 'N', 'S', 'E', 'W'])
/** "SW 2ND ST" → "SW 2nd St". */
export const street = (s: string) => s.toLowerCase().split(' ').map((w) => (KEEP.has(w.toUpperCase()) ? w.toUpperCase() : w.replace(/^[a-z]/, (c) => c.toUpperCase()))).join(' ')
