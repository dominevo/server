/**
 * The reads `home-read` is made of, each one the CALLER's own call of the capability method that
 * owns the data (planning#1665): the same gate, the same cut and the same refusals as when their
 * app calls it. Nothing here reads a provider directly.
 */
import type {
  CalendarsReadCheckedResult,
  EventSearchInput,
  EventSearchResult,
  ISnapshotOrchestrator,
  WeatherForecastAnswer,
  WeatherPlace,
} from '@dominevo/types'
import { TRPCError } from '@trpc/server'
import type {
  HomeArea,
  HomeDevice,
  HomePictureRead,
  HomeReads,
  HomeStatuses,
} from '../../core/home-read/ports.js'
import { type ChangeCaps, changeCallerThrough, switchableBy } from './home-changes.js'
import type { mountAllCaps } from './generated-cap-mounts.js'
import type { TrpcContext } from './trpc.context.js'
import { createCallerFactory, trpcRouter } from './trpc.middleware.js'

type HomeReadCaps = Pick<
  ReturnType<typeof mountAllCaps>,
  'deviceManager' | 'pipelineAnalytics' | 'calendarsRead' | 'weatherForecast' | 'snapshot'
>

/** The methods asked, on a caller that already IS the person: nothing here says who asks. */
export interface HomeCaller {
  readonly deviceManager: {
    listAll(input: { projection: 'slim' }): Promise<readonly HomeDevice[]>
    listAreas(): Promise<readonly HomeArea[]>
    listDeviceIdsByCaps(input: { capNames: string[] }): Promise<readonly number[]>
    getDeviceStatusAggregateBatch(input: {
      deviceIds: readonly number[]
      caps: readonly string[]
    }): Promise<HomeStatuses>
  }
  readonly pipelineAnalytics: { searchEvents(input: EventSearchInput): Promise<EventSearchResult> }
  readonly snapshot: {
    getSnapshotLinks(input: {
      targets: { deviceId: number }[]
    }): ReturnType<ISnapshotOrchestrator['getSnapshotLinks']>
  }
  readonly weatherForecast: {
    listPlaces(input: Record<string, never>): Promise<readonly WeatherPlace[]>
    getForecast(input: {
      placeId?: string
      days: number
      hours: number
    }): Promise<WeatherForecastAnswer>
  }
  readonly calendarsRead: {
    listEventsChecked(input: {
      startMs: number
      endMs: number
    }): Promise<CalendarsReadCheckedResult>
  }
}

/** `pipelineAnalytics.searchEvents` answers for so many cameras and lists so many tracks at a time. */
const SEARCH_CAMERAS = 50
const SEARCH_LIMIT = 50
/** The origins of a track no camera saw: a device that switched, a sound. */
const NOT_SEEN = ['sensor', 'audio'] as const

const REFUSED: ReadonlySet<string> = new Set(['FORBIDDEN', 'UNAUTHORIZED'])

/** The gate of the pages of the cameras, for this person and this camera. Its signed address stays here. */
async function pictureThrough(
  { snapshot }: Pick<HomeCaller, 'snapshot'>,
  deviceId: number,
): Promise<HomePictureRead | null> {
  try {
    const [link] = await snapshot.getSnapshotLinks({ targets: [{ deviceId }] })
    if (link === undefined) throw new Error('The hub said nothing of the camera')
    const { capturedAt, ageMs, battery, stateReason: state } = link
    return { capturedAt, ageMs, battery, state }
  } catch (error) {
    if (error instanceof TRPCError && REFUSED.has(error.code)) return null
    throw error
  }
}

function chunksOf<T>(items: readonly T[], size: number): readonly (readonly T[])[] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  )
}

export function homeReadsFrom(caller: HomeCaller, switchable: HomeReads['switchable']): HomeReads {
  return {
    switchable,
    devices: () => caller.deviceManager.listAll({ projection: 'slim' }),
    areas: () => caller.deviceManager.listAreas(),
    devicesWith: (capNames) =>
      caller.deviceManager.listDeviceIdsByCaps({ capNames: [...capNames] }),
    async statuses(deviceIds, statusCaps) {
      if (deviceIds.length === 0) return {}
      return caller.deviceManager.getDeviceStatusAggregateBatch({
        deviceIds: [...deviceIds],
        caps: [...statusCaps],
      })
    },
    async sightings({ cameraIds, what, minutes }) {
      const parts = await Promise.all(
        chunksOf(cameraIds, SEARCH_CAMERAS).map(async (deviceIds) => {
          const found = await caller.pipelineAnalytics
            .searchEvents({
              deviceIds: [...deviceIds],
              windowMinutes: minutes,
              limit: SEARCH_LIMIT,
              excludeSources: [...NOT_SEEN],
              ...(what !== null ? { className: what } : {}),
            })
            .catch(() => null)
          return { deviceIds, found: found?.tracks ? { ...found, tracks: found.tracks } : null }
        }),
      )
      const read = parts.flatMap(({ found }) => (found === null ? [] : [found]))
      const more = read.map((part) => part.moreTracksAvailable)
      return {
        items: read.flatMap((part) => part.tracks),
        unreadCameraIds: parts.flatMap(({ deviceIds, found }) => (found === null ? deviceIds : [])),
        leftOut: read.reduce((sum, part) => sum + part.tracksTruncated, 0),
        mayBeMore: more.includes(true) ? true : more.includes(null) ? null : false,
      }
    },
    picture: (cameraId) => pictureThrough(caller, cameraId),
    weatherPlaces: () => caller.weatherForecast.listPlaces({}),
    forecast: (placeId) =>
      caller.weatherForecast.getForecast({
        ...(placeId !== null ? { placeId } : {}),
        days: 2,
        hours: 0,
      }),
    calendar: (fromMs, toMs) =>
      caller.calendarsRead.listEventsChecked({ startMs: fromMs, endMs: toMs }),
  }
}

/** The same over the caps the hub mounts, as whoever `ctx` is. */
export function homeReadsThrough(caps: HomeReadCaps & ChangeCaps, ctx: TrpcContext): HomeReads {
  const { deviceManager, pipelineAnalytics, calendarsRead, weatherForecast, snapshot } = caps
  const asked = trpcRouter({
    deviceManager,
    pipelineAnalytics,
    calendarsRead,
    weatherForecast,
    snapshot,
  })
  return homeReadsFrom(createCallerFactory(asked)(ctx), (deviceIds) =>
    switchableBy(ctx, (as) => changeCallerThrough(caps, as), deviceIds),
  )
}
