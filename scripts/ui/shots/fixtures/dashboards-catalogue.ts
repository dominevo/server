/**
 * What the pictures of the design catalogue need besides `dashboards`: a calendar, what a camera saw,
 * and a light with a whole card. Load it first:
 * `--fixtures dashboards-catalogue,dashboards,hero-switch-light,helpers`.
 */
import { lampOn } from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/tiles'
import { CARD_DEVICE } from '../../../design/catalogue/dashboard-samples'
import dashboardsArea from './dashboards'
import { defineFixtures } from './_define'
import { NOW } from './_time'

const HOUR = 3_600_000
const HOME = 'cal-home'
const WORK = 'cal-work'

const calendar = (id: string, name: string, color: string) => ({
  id,
  name,
  source: 'addon',
  providerAddonId: 'demo',
  enabled: true,
  visible: true,
  defaultColor: color,
  color,
})
const event = (id: string, calendarId: string, title: string, inHours: number, hours: number) => ({
  id,
  calendarId,
  title,
  startMs: NOW + inHours * HOUR,
  endMs: NOW + (inHours + hours) * HOUR,
})

const sighting = (at: number, className: string, minutes: number) => ({
  trackId: `sighting-${at}`,
  deviceId: 101,
  className,
  label: null,
  subLabel: null,
  firstSeen: NOW - minutes * 60_000 - 20_000,
  lastSeen: NOW - minutes * 60_000,
  active: false,
})

interface TilesInput {
  readonly deviceIds: readonly number[]
}
interface TilesAnswer {
  readonly tiles: readonly (object | null)[]
}

/** The light with a whole card, and those the list of the lights that are on names. */
const LAMPS: ReadonlyMap<number, object> = new Map(
  [
    { id: CARD_DEVICE, name: 'Porch lamp' },
    { id: 143, name: 'Path light' },
    { id: 141, name: 'Ceiling light' },
    { id: 111, name: 'Reading lamp' },
    { id: 142, name: 'Desk lamp' },
  ].map(({ id, name }) => [id, lampOn(id, name)]),
)
const tilesOf = dashboardsArea.handlers['deviceTiles.getTiles']

function getTiles(input: TilesInput): object {
  if (typeof tilesOf !== 'function') throw new Error('dashboards: no tiles')
  const answer: TilesAnswer = tilesOf(input)
  return {
    ...answer,
    tiles: input.deviceIds.map((id, at) => LAMPS.get(id) ?? answer.tiles[at] ?? null),
  }
}

export default defineFixtures({
  area: 'dashboards-catalogue',
  description: 'The design catalogue: every dashboard widget in every style and size',
  handlers: {
    'addonWidgets.listWidgets': [],
    'deviceTiles.getTiles': getTiles,
    'calendarsRead.listCalendars': [
      calendar(HOME, 'Family', '#3B82F6'),
      calendar(WORK, 'Work', '#10B981'),
    ],
    'calendarsRead.listEvents': [
      event('e1', WORK, 'Weekly meeting', 1, 1),
      event('e2', HOME, 'Dentist', 5, 1),
      event('e3', HOME, 'Dinner with friends', 10, 3),
      event('e4', WORK, 'Planning', 24, 2),
      event('e5', HOME, 'Swimming lesson', 30, 1),
      event('e6', HOME, 'Paper collection', 48, 1),
    ],
    'pipelineAnalytics.listRecentTracks': {
      tracks: [
        sighting(1, 'person', 4),
        sighting(2, 'vehicle', 31),
        sighting(3, 'animal', 58),
        sighting(4, 'person', 96),
        sighting(5, 'person', 130),
        sighting(6, 'vehicle', 185),
      ],
      nextCursor: null,
    },
  },
})
