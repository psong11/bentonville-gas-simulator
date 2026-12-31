/**
 * Downloads every raw public source into data/raw/ (gitignored). One-shot and
 * cached: delete a file to refresh it. The app never talks to these servers.
 *
 *   npm run data:fetch
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'

const RAW = new URL('../data/raw/', import.meta.url).pathname
mkdirSync(RAW, { recursive: true })
import { BBOX } from './bbox.ts'

const CITY = 'https://gis.bentonvillear.com/arcgis/rest/services'
const LAYERS: Record<string, { url: string; fields: string; clip: boolean }> = {
  centerlines: { url: `${CITY}/Transportation/NewWorldCenterlines18/MapServer/0`, fields: 'OBJECTID,FullStreetName,StreetName,FUNC_CLASS,ROAD_DESIGN,MPH,LANES,OWNERSHIP,LPostalCity', clip: false },
  // Unfiltered county-wide FEMA queries overload the city's server, so always clip these.
  flood_sfha: { url: `${CITY}/Stormwater/FEMA_DATA/MapServer/44`, fields: '*', clip: true },
  flood_500yr: { url: `${CITY}/Stormwater/FEMA_DATA/MapServer/62`, fields: '*', clip: true },
  traffic_counts: { url: `${CITY}/Planning/2025_Traffic_Counts/MapServer/0`, fields: 'OBJECTID,MostRecentADT,FunctionalClass,Route,TruckPercent', clip: true },
  addresses: { url: `${CITY}/Planning/Bentonville_Addresses23/FeatureServer/2`, fields: 'OBJECTID', clip: true },
  city_limits: { url: `${CITY}/Planning/COB_City_Limits/MapServer/0`, fields: 'OBJECTID', clip: false },
}

const save = (name: string, data: string | Uint8Array) => {
  writeFileSync(RAW + name, data)
  console.log(`  saved ${name}`)
}

async function arcgis(name: string) {
  const { url, fields, clip } = LAYERS[name]
  const features: unknown[] = []
  for (let offset = 0; ; ) {
    const q = new URLSearchParams({ where: '1=1', outFields: fields, outSR: '4326', f: 'geojson', resultOffset: String(offset), resultRecordCount: '1000' })
    if (clip) {
      q.set('geometry', `${BBOX.w},${BBOX.s},${BBOX.e},${BBOX.n}`)
      q.set('geometryType', 'esriGeometryEnvelope')
      q.set('inSR', '4326')
    }
    const page = (await (await fetch(`${url}/query?${q}`)).json()) as { features?: unknown[] }
    if (!page.features?.length) break
    features.push(...page.features)
    offset += page.features.length
  }
  save(`${name}.geojson`, JSON.stringify({ type: 'FeatureCollection', features }))
}

async function overpass(name: string, body: string) {
  const query = `[out:json][timeout:110][bbox:${BBOX.s},${BBOX.w},${BBOX.n},${BBOX.e}];(${body});out tags geom;`
  const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: new URLSearchParams({ data: query }), headers: { 'User-Agent': 'city-model-etl/2.0' } })
  if (!r.ok) throw new Error(`overpass ${r.status}`)
  save(name, await r.text())
}

/** Block groups with median year built. Needs CENSUS_API_KEY; without it the build uses a distance-from-downtown estimate. */
async function census() {
  const key = process.env.CENSUS_API_KEY
  if (!key) return console.log('  CENSUS_API_KEY not set, skipping housing age')
  const rows = (await (await fetch(`https://api.census.gov/data/2023/acs/acs5?get=B25035_001E&for=block%20group:*&in=state:05%20county:007%20tract:*&key=${key}`)).json()) as string[][]
  const year = new Map(rows.slice(1).map((r) => [r.slice(1).join(''), Number(r[0])]))
  const base = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Tracts_Blocks/MapServer'
  const layers = ((await (await fetch(`${base}?f=json`)).json()) as { layers: { id: number; name: string }[] }).layers
  const id = layers.find((l) => l.name.trim().toLowerCase() === 'census block groups')!.id
  const q = new URLSearchParams({ where: "STATE='05' AND COUNTY='007'", outFields: 'GEOID', outSR: '4326', f: 'geojson' })
  const fc = (await (await fetch(`${base}/${id}/query?${q}`)).json()) as { features: { properties: Record<string, unknown> }[] }
  for (const f of fc.features) {
    const y = year.get(String(f.properties.GEOID))
    f.properties.median_year_built = y && y > 1900 ? y : null
  }
  save('acs_block_groups.geojson', JSON.stringify(fc))
}

async function terrain() {
  const q = new URLSearchParams({ bbox: `${BBOX.w},${BBOX.s},${BBOX.e},${BBOX.n}`, bboxSR: '4326', imageSR: '4326', size: '600,600', format: 'tiff', pixelType: 'F32', interpolation: 'RSP_BilinearInterpolation', f: 'image' })
  const r = await fetch(`https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?${q}`)
  save('dem.tif', new Uint8Array(await r.arrayBuffer()))
}

const jobs: [string, () => Promise<unknown>][] = [
  ...Object.keys(LAYERS).map((k): [string, () => Promise<unknown>] => [`${k}.geojson`, () => arcgis(k)]),
  ['osm_buildings.json', () => overpass('osm_buildings.json', 'way["building"];relation["building"];')],
  ['osm_land.json', () => overpass('osm_land.json', 'way["natural"="water"];relation["natural"="water"];way["waterway"~"stream|river"];way["leisure"~"park|golf_course"];way["natural"="wood"];relation["natural"="wood"];way["landuse"="forest"];way["aeroway"="runway"];')],
  ['acs_block_groups.geojson', census],
  ['dem.tif', terrain],
]
for (const [file, job] of jobs) {
  if (existsSync(RAW + file)) console.log(`  ${file} cached`)
  else await job()
}
