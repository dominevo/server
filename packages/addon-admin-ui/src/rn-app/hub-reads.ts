/**
 * The hub as the kit reaches it, typed: a kit read gives `unknown`, so every answer is parsed with the
 * schema its capability exports. A method the hub does not have (the kit answers `null`) fails as the
 * tRPC client of the web page does, so the data layer says "not on this hub" the same way.
 */
import {
  addonsCapability,
  calendarsReadCapability,
  dashboardsCapability,
  deviceHistoryCapability,
  deviceTilesCapability,
  PreferencesGetOutputSchema,
  placesCapability,
  weatherForecastCapability,
} from '@dominevo/types'
// The one list of the device manager, without its capability (planning#1696).
import { DeviceInfoListSchema } from '@dominevo/types/client'
import { type KitCapClient, logger } from '@dominevo/viewer-kit'
import { z } from 'zod'
import type { DashboardHubReads } from '../dashboards/data/host'
import type { DashboardSavePort, DashboardsPort } from '../dashboards/data/port'

/** Only what the app tells of a track: the capability's own schema is far larger than that. */
const SightingsSchema = z.object({
  tracks: z.array(
    z.object({
      trackId: z.string(),
      deviceId: z.number(),
      className: z.string(),
      label: z.string().optional(),
      subLabel: z.string().optional(),
      lastSeen: z.number(),
      active: z.boolean(),
    }),
  ),
})

/** A read the hub never answers errors instead of hanging. */
const READ_DEADLINE_MS = 20_000

/** The hub answered, and this version cannot read it. */
export class UnreadableAnswer extends Error {
  constructor(path: string) {
    super(`the hub's answer to ${path} could not be read`)
    this.name = 'UnreadableAnswer'
  }
}

interface Read<T> {
  readonly query: (input?: unknown) => Promise<T>
}

function read<T>(
  client: KitCapClient,
  capability: string,
  method: string,
  output: z.ZodType<T>,
): Read<T> {
  const path = `${capability}.${method}`
  return {
    query: async (input) => {
      const answer = await client.query(
        capability,
        method,
        typeof input === 'object' && input !== null ? input : {},
        { deadlineMs: READ_DEADLINE_MS },
      )
      if (answer === null) throw new Error(`No procedure found on path "${path}"`)
      const parsed = output.safeParse(answer)
      if (!parsed.success) {
        logger.warn('dashboards', `the answer of ${path} could not be read`, {
          issues: parsed.error.issues.length,
        })
        throw new UnreadableAnswer(path)
      }
      return parsed.data
    },
  }
}

export function createHubReads(client: KitCapClient): DashboardHubReads {
  const tiles = deviceTilesCapability.methods
  const calendars = calendarsReadCapability.methods
  const weather = weatherForecastCapability.methods
  const history = deviceHistoryCapability.methods
  return {
    deviceTiles: {
      getTiles: read(client, 'deviceTiles', 'getTiles', tiles.getTiles.output),
      listSections: read(client, 'deviceTiles', 'listSections', tiles.listSections.output),
      resolveWidgets: read(client, 'deviceTiles', 'resolveWidgets', tiles.resolveWidgets.output),
      getDeviceAttention: read(
        client,
        'deviceTiles',
        'getDeviceAttention',
        tiles.getDeviceAttention.output,
      ),
      getSystemSummary: read(
        client,
        'deviceTiles',
        'getSystemSummary',
        tiles.getSystemSummary.output,
      ),
      getClusterSummary: read(
        client,
        'deviceTiles',
        'getClusterSummary',
        tiles.getClusterSummary.output,
      ),
      getRecordingSummary: read(
        client,
        'deviceTiles',
        'getRecordingSummary',
        tiles.getRecordingSummary.output,
      ),
    },
    places: { list: read(client, 'places', 'list', placesCapability.methods.list.output) },
    deviceManager: {
      listAll: read(client, 'deviceManager', 'listAll', DeviceInfoListSchema),
    },
    calendarsRead: {
      listCalendars: read(client, 'calendarsRead', 'listCalendars', calendars.listCalendars.output),
      listEvents: read(client, 'calendarsRead', 'listEvents', calendars.listEvents.output),
    },
    pipelineAnalytics: {
      listRecentTracks: read(client, 'pipelineAnalytics', 'listRecentTracks', SightingsSchema),
    },
    weatherForecast: {
      getForecast: read(client, 'weatherForecast', 'getForecast', weather.getForecast.output),
      listPlaces: read(client, 'weatherForecast', 'listPlaces', weather.listPlaces.output),
    },
    addons: { list: read(client, 'addons', 'list', addonsCapability.methods.list.output) },
    deviceHistory: {
      listSeries: read(client, 'deviceHistory', 'listSeries', history.listSeries.output),
      query: read(client, 'deviceHistory', 'query', history.query.output),
    },
  }
}

/** The batched read of values, for what a tile does not carry: the battery of a chip. */
export function createValueReads(client: KitCapClient) {
  const { readValues } = deviceTilesCapability.methods
  return read(client, 'deviceTiles', 'readValues', readValues.output)
}

/** The person's own preferences of one namespace, as stored. */
export function createPreferenceReads(client: KitCapClient) {
  const got = read(client, 'preferences', 'get', PreferencesGetOutputSchema)
  return {
    valueOf: async (namespace: string): Promise<unknown> => {
      const { rows } = await got.query({ namespaces: [namespace] })
      return rows.find((row) => row.namespace === namespace)?.value ?? null
    },
  }
}

/** The dashboards themselves, read. */
export function createDashboardReads(
  client: KitCapClient,
): Pick<DashboardsPort, 'list' | 'get' | 'judgeConditions'> {
  const { list, get, judgeConditions } = dashboardsCapability.methods
  const judged = read(client, 'dashboards', 'judgeConditions', judgeConditions.output)
  const listed = read(client, 'dashboards', 'list', list.output)
  const one = read(client, 'dashboards', 'get', get.output)
  return {
    list: () => listed.query({}),
    get: (id) => one.query({ id }),
    judgeConditions: (conditions) => judged.query({ conditions }),
  }
}

/** A save the hub has to answer within this; past it nobody knows whether it was written. */
const SAVE_DEADLINE_MS = 30_000

/**
 * A failed save as the data layer reads failures (`callFailureOf`): one that never left carries the
 * code of "not connected", one the hub refused carries the hub's code in `data`, and any other stays
 * unanswered, so the saver looks for it in what the hub holds next.
 */
class SaveNotSent extends Error {
  readonly code = 'HUB_NOT_CONNECTED'
}

class SaveRefused extends Error {
  readonly data: { readonly code: string }
  constructor(code: string) {
    super(`the hub refused the save (${code})`)
    this.data = { code }
  }
}

function saveFailure(error: unknown): unknown {
  const failure = typeof error === 'object' && error !== null ? Reflect.get(error, 'failure') : null
  if (failure === 'not-sent') return new SaveNotSent('the save did not leave')
  const code = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : null
  return failure === 'refused' && typeof code === 'string' ? new SaveRefused(code) : error
}

/** The one write of the app: a whole dashboard over the revision it was read at. */
export function createDashboardWrites(client: KitCapClient): DashboardSavePort {
  const { output } = dashboardsCapability.methods.update
  return {
    update: async (update) => {
      const answer = await client
        .mutate('dashboards', 'update', { ...update }, { deadlineMs: SAVE_DEADLINE_MS })
        .catch((error: unknown) => {
          throw saveFailure(error)
        })
      if (answer === null) throw new Error('No procedure found on path "dashboards.update"')
      const parsed = output.safeParse(answer)
      // Written, and unreadable: nobody knows what the hub holds, which is what a lost answer is.
      if (!parsed.success) throw new UnreadableAnswer('dashboards.update')
      return parsed.data
    },
  }
}
