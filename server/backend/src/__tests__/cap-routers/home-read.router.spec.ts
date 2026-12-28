/**
 * `home-read` asks the hub AS ITS CALLER (planning#1665): through the live routers of the caps that
 * own the data, a person who holds one room is answered about that room and nothing else.
 *
 * Disarm check: the inner calls made with an administrator's context -> the other room appears, and
 * the calendars are read without the feature. `projection` left out -> the configuration is read.
 */
import {
  AreaSchema,
  type CalendarEvent,
  CalendarsReadCheckedResultSchema,
  type DeviceInfo,
  DeviceInfoSchema,
  DeviceType,
  type EventSearchInput,
  EventSearchResultSchema,
  type GrantItem,
  type HomeAnswer,
  snapshotCapability,
  WeatherForecastAnswerSchema,
  WeatherPlaceSchema,
} from '@dominevo/types'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { TRPCError } from '@trpc/server'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { type HomeCaller, homeReadsFrom } from '../../api/trpc/home-reads.js'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
import { createHomeReadProvider } from '../../core/home-read/home-read.provider.js'
import { forecastOf, HOME_PLACE } from '../../core/home-read/__tests__/made-up-home.js'
import { installPolicy, removePolicy } from '../feature-policy-fixture.js'
import {
  buildMountedCapRouterForTest,
  type CreateCallerCapableRouter,
  invokeProcedure,
  makeCtx,
} from './harness.js'

const HERS = 1
const OTHER = 2
const NOW = new Date(2026, 11, 27, 14, 30).getTime()

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: (id) => ([HERS, OTHER].includes(id) ? 'camera' : null),
  getLocation: () => null,
}

const camera = (id: number, name: string) => ({
  id,
  stableId: `s${id}`,
  addonId: 'provider',
  name,
  type: DeviceType.Camera,
  location: null,
  areaId: null,
  online: true,
  disabled: false,
  isCamera: true,
  parentDeviceId: null,
  linkDeviceId: null,
  features: [],
  config: {},
  metadata: null,
})
const FLEET = [camera(HERS, 'Camera sua'), camera(OTHER, 'Camera altrui')]
const EVENT: CalendarEvent = {
  id: 'e',
  calendarId: 'c',
  title: 'Dentista',
  startMs: NOW,
  endMs: NOW + 1,
}

function world() {
  const searched: EventSearchInput[] = []
  const listed: unknown[] = []
  const deviceManager = buildMountedCapRouterForTest('device-manager', () => ({
    listAll: async (input: unknown) => {
      listed.push(input)
      return FLEET
    },
    listAreas: async () => [],
    getDeviceStatusAggregateBatch: async () => ({}),
    listDeviceIdsByCaps: async () => [HERS, OTHER],
  }))
  const pipelineAnalytics = buildMountedCapRouterForTest('pipeline-analytics', () => ({
    searchEvents: async (input: EventSearchInput) => {
      searched.push(input)
      return {
        window: { sinceMs: 0, untilMs: NOW },
        tracks: [],
        tracksTruncated: 0,
        moreTracksAvailable: false,
        events: { state: 'not-asked' },
        linksUnavailable: null,
        unavailable: {},
      }
    },
  }))
  const calendarsRead = buildMountedCapRouterForTest('calendars-read', () => ({
    listEventsChecked: async () => ({ events: [EVENT], unread: [] }),
  }))

  const photographed: number[] = []
  const snapshot = buildMountedCapRouterForTest('snapshot', () => ({
    getSnapshotLinks: async ({ targets }: { targets: { deviceId: number }[] }) =>
      targets.map(({ deviceId }) => {
        photographed.push(deviceId)
        return {
          deviceId,
          url: `/addon/snapshot/link/${deviceId}.jpg?exp=1&sig=SIGNED`,
          capturedAt: NOW,
          ageMs: 0,
          expiresAt: NOW + 120_000,
          width: null,
          neverCaptured: false,
          sleeping: false,
          stateReason: null,
          battery: false,
        }
      }),
  }))

  const askedBy: unknown[] = []
  const weatherForecast = buildMountedCapRouterForTest('weather-forecast', () => ({
    listPlaces: async () => [HOME_PLACE],
    getForecast: async (input: { readonly caller?: unknown }) => {
      askedBy.push(input.caller)
      return forecastOf(HOME_PLACE)
    },
  }))

  const callerOf = (ctx: TrpcContext): HomeCaller => {
    const ask = async <S extends z.ZodType>(
      router: CreateCallerCapableRouter,
      method: string,
      output: S,
      input?: unknown,
    ): Promise<z.infer<S>> => {
      const result = await invokeProcedure(router, method, ctx, input)
      if (!result.ok) {
        if (result.code === 'FORBIDDEN') throw new TRPCError({ code: 'FORBIDDEN' })
        throw new Error(result.code)
      }
      return output.parse(result.value)
    }
    return {
      deviceManager: {
        listAll: (input) =>
          ask(deviceManager, 'listAll', z.array(DeviceInfoSchema.partial()), input).then((rows) =>
            FLEET.filter((row) => rows.some((seen: Partial<DeviceInfo>) => seen.id === row.id)),
          ),
        listAreas: () => ask(deviceManager, 'listAreas', z.array(AreaSchema)),
        listDeviceIdsByCaps: (input) =>
          ask(deviceManager, 'listDeviceIdsByCaps', z.array(z.number()), input),
        getDeviceStatusAggregateBatch: (input) =>
          ask(
            deviceManager,
            'getDeviceStatusAggregateBatch',
            z.record(z.string(), z.record(z.string(), z.unknown())),
            input,
          ),
      },
      pipelineAnalytics: {
        searchEvents: (input) =>
          ask(pipelineAnalytics, 'searchEvents', EventSearchResultSchema, input),
      },
      snapshot: {
        getSnapshotLinks: (input) =>
          ask(
            snapshot,
            'getSnapshotLinks',
            snapshotCapability.methods.getSnapshotLinks.output,
            input,
          ),
      },
      weatherForecast: {
        listPlaces: (input) =>
          ask(weatherForecast, 'listPlaces', z.array(WeatherPlaceSchema), input),
        getForecast: (input) =>
          ask(weatherForecast, 'getForecast', WeatherForecastAnswerSchema, input),
      },
      calendarsRead: {
        listEventsChecked: (input) =>
          ask(calendarsRead, 'listEventsChecked', CalendarsReadCheckedResultSchema, input),
      },
    }
  }
  const readsOf = (items: GrantItem[]) =>
    homeReadsFrom(
      callerOf({
        ...makeCtx('user', { scopes: [{ type: 'grants', items }] }),
        deviceScopeLookup: lookup,
        deviceFleet: () => FLEET,
      }),
      async () => new Set(),
    )
  return {
    photographed,
    readsAs: (...items: GrantItem[]) => readsOf(items),
    searched,
    listed,
    askedBy,
    as: (...items: GrantItem[]) => createHomeReadProvider(readsOf(items), () => NOW),
  }
}

const names = (answer: HomeAnswer) =>
  answer.block?.type === 'devices' ? answer.block.rows.map((row) => row.name) : []
const HER_CAMERA: GrantItem = { kind: 'device', deviceId: HERS }

beforeEach(async () => {
  await installPolicy()
})
afterEach(() => removePolicy())

describe('home-read for a person who holds one camera', () => {
  it('lists that one, and does not name the other even in a hint', async () => {
    const provider = world().as(HER_CAMERA)
    expect(names(await provider.devices({}))).toEqual(['Camera sua'])
    expect(JSON.stringify(await provider.devices({ name: 'altrui' }))).not.toContain('altrui')
    expect(JSON.stringify(await provider.events({ camera: 'altrui' }))).not.toContain('altrui')
  })

  it('reads the devices without their configuration', async () => {
    const { as, listed } = world()
    await as(HER_CAMERA).devices({})
    expect(listed.length).toBeGreaterThan(0)
    for (const input of listed) expect(input).toMatchObject({ projection: 'slim' })
  })

  it('searches the events of that camera only', async () => {
    const { as, searched } = world()
    await as(HER_CAMERA).events({})
    expect(searched.map((input) => input.deviceIds)).toEqual([[HERS]])
    // What was heard or switched was not seen: it is left out where the counting is done.
    expect(searched[0]?.excludeSources).toEqual(['sensor', 'audio'])
  })

  it('answers for that camera only, and carries no address of its picture', async () => {
    const { as, photographed } = world()
    const mine = await as(HER_CAMERA).camera({ camera: 'telecamere' })
    expect(mine.block).toMatchObject({ type: 'pictures', cameras: [{ deviceId: HERS }] })
    expect(photographed).toEqual([HERS])
    expect(JSON.stringify(mine)).not.toMatch(/SIGNED|\/addon\/|url/)
    const other = await as(HER_CAMERA).camera({ camera: 'altrui' })
    expect(other.block).toBeNull()
    expect(JSON.stringify(other)).not.toContain('altrui')
    expect(photographed).toEqual([HERS])
  })

  it('is refused by the gate of the picture itself, not only by the list', async () => {
    const { readsAs, photographed } = world()
    const reads = readsAs(HER_CAMERA)
    expect(await reads.picture(OTHER)).toBeNull()
    expect(photographed).toEqual([])
    expect(await reads.picture(HERS)).toEqual({
      capturedAt: NOW,
      ageMs: 0,
      battery: false,
      state: null,
    })
  })

  it('reads the calendars with the feature, and is refused without it', async () => {
    const { as } = world()
    const feature = (effect: 'grant' | 'revoke'): GrantItem => ({
      kind: 'feature',
      featureId: 'calendars.view',
      effect,
    })
    expect((await as(HER_CAMERA, feature('grant')).calendar({})).about.count).toBe(1)
    await expect(as(HER_CAMERA, feature('revoke')).calendar({})).rejects.toThrow('FORBIDDEN')
  })

  it('reads the forecast as them, and without the feature answers that there is none', async () => {
    const { as, askedBy } = world()
    const feature = (effect: 'grant' | 'revoke'): GrantItem => ({
      kind: 'feature',
      featureId: 'weather.view',
      effect,
    })
    const read = await as(HER_CAMERA, feature('grant')).weather({ day: 'tomorrow' })
    expect(read.block?.type).toBe('values')
    // Places are a person's own: the one asked about is whoever asks the hub, never the addon.
    expect(askedBy).toEqual([expect.objectContaining({ userId: 'user-user', isAdmin: false })])
    const refused = await as(HER_CAMERA, feature('revoke')).weather({ day: 'tomorrow' })
    expect(refused).toMatchObject({ block: null, credit: null })
    expect(askedBy).toHaveLength(1)
  })
})
