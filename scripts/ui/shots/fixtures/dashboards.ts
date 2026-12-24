/** The tiles and the history of the demo dashboards; the dashboards are in `stubs/dashboards-port.ts`. */
import { DEMO_TILES } from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/demo-home'
import { defineFixtures } from './_define'

const DAY_MS = 86_400_000
const STEP_MS = 900_000
const KEY = 'cap:temperature-sensor.celsius'

interface ReadManyInput {
  readonly from: number
  readonly to: number
}

/** A calm day: lower at dawn, higher in the afternoon. */
const degrees = (t: number): number => 20.4 + 0.9 * Math.sin((t / DAY_MS) * Math.PI * 2 - 2)

const series = {
  key: KEY,
  scope: '',
  kind: 'gauge',
  unit: '°C',
  values: null,
  displayName: 'Temperature',
  source: 'cap',
}

function dayOf({ from, to }: ReadManyInput) {
  const count = Math.floor((to - from) / STEP_MS)
  const points = Array.from({ length: count }, (_, i) => {
    const t = from + i * STEP_MS
    const v = degrees(t)
    return { t, count: 1, min: v, max: v, mean: v, twMean: v, last: v }
  })
  return { resolution: 'raw', series: [{ scope: '', points, before: null }] }
}

export default defineFixtures({
  area: 'dashboards',
  description: 'Dashboards: a home with every core widget, and a page with what has no state',
  handlers: {
    'deviceTiles.getTiles': ({ deviceIds }: { readonly deviceIds: readonly number[] }) => ({
      unchanged: false,
      revision: 'r1',
      tiles: deviceIds.map((id) => DEMO_TILES.get(id) ?? null),
    }),
    'mut:deviceTiles.run': { status: 'ok', pending: false },
    'deviceHistory.listSeries': [series],
    'deviceHistory.queryMany': (input: ReadManyInput) => ({
      results: [{ ok: true, result: dayOf(input) }],
    }),
  },
})
