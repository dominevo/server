/**
 * The stays through the REAL addon (D1250): a report the history took, and the hourly pass, both
 * end in saved rows. Only the hub around the addon is a stand-in; every coordinate is invented.
 */
import {
  type CapCaller,
  createRecordsAccess,
  type IPersonalDeviceAppProvider,
  type ProviderRegistration,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import type { PersonalDeviceHandle } from '../personal-device-ports.js'
import { personalDeviceRegistry } from '../personal-device-registry.js'
import { PersonalDevicesProviderAddon } from '../personal-devices.addon.js'
import { STAY_ADDRESS_PASS_MS, STAY_RUN_DELAY_MS } from '../stays/stay-recorder.js'
import { StayStore } from '../stays/stay-store.js'
import { STAY_LATITUDE_KEY } from '../stays/stay-trail.js'

const PHONE = 7
const HOUR = 3_600_000
const T0 = 1_800_000_000_000
const caller: CapCaller = { userId: 'alice', isAdmin: false }
const OWNER = 'provider-personal-devices'

const TRAIL = [
  { at: T0 - 6 * HOUR, lat: 10, lon: 20 },
  { at: T0 - 5 * HOUR, lat: 10.1, lon: 20.1 },
]

function quietLogger(): Record<string, unknown> {
  const noop = (): void => {}
  const logger: Record<string, unknown> = { info: noop, warn: noop, error: noop, debug: noop }
  logger['child'] = () => logger
  logger['withTags'] = () => logger
  return logger
}

const handle: PersonalDeviceHandle = {
  deviceId: PHONE,
  snapshot: () => ({
    installationId: 'inst-1',
    userId: 'alice',
    name: 'Phone',
    kind: 'phone',
    model: 'Test',
    appVersion: '1',
    lastReportAt: null,
    pairedWith: null,
    positionAccess: null,
  }),
  refreshInfo: async () => undefined,
  rebind: async () => undefined,
  pairWith: async () => undefined,
  repointPairedWith: async () => undefined,
  applyReport: async () => ({
    locationsSorted: false,
    locationsIgnored: null,
    locationsApplied: 2,
    trail: 'recorded',
    newReadings: [],
  }),
}

const disposers: (() => void | Promise<void>)[] = []

async function boot(hubLanguage: string) {
  const world = makeRecordsWorld()
  await world.provider.init()
  const records = createRecordsAccess({
    owner: OWNER,
    transport: world.transportFor(OWNER),
    secrets: null,
  })
  const locales: string[] = []
  const store: Record<string, unknown> = { pushActionKey: 'test-key' }
  const settings = {
    readAddonStore: async () => store,
    writeAddonStore: async (patch: Record<string, unknown>) => {
      Object.assign(store, patch)
    },
    readDeviceStore: async () => ({}),
    writeDeviceStore: async () => {},
    readDeviceStoreBatch: async () => new Map(),
    listDeviceStoreIds: async () => [],
    setSection: async () => {},
  }
  const addon = new PersonalDevicesProviderAddon()
  const result = await addon.initialize({
    id: OWNER,
    dataDir: '/tmp/dominevo-stay-wiring-none',
    addonConfig: {},
    kernel: {},
    records,
    settings,
    logger: quietLogger(),
    eventBus: { emit: () => {}, subscribe: () => () => {}, getRecent: () => [] },
    addDisposer: (fn: () => void) => disposers.push(fn),
    api: {
      deviceManager: { getDevice: { query: async () => ({ ownerUserId: 'alice' }) } },
      system: { info: { query: async () => ({ defaultLanguage: hubLanguage }) } },
      places: { list: { query: async () => [] } },
      geocoder: {
        reverse: {
          query: async (input: { locale: string }) => {
            locales.push(input.locale)
            return { state: 'found', address: { displayName: 'Invented street' } }
          },
        },
      },
      deviceHistory: {
        query: {
          query: async (input: { key: string; from: number; to: number }) => ({
            series: [
              {
                before: null,
                points: TRAIL.filter((p) => p.at >= input.from && p.at <= input.to).map((p) => ({
                  t: p.at,
                  last: input.key === STAY_LATITUDE_KEY ? p.lat : p.lon,
                })),
              },
            ],
            truncated: false,
          }),
        },
      },
    },
  } as never)
  const providers: readonly ProviderRegistration[] =
    result !== undefined && 'providers' in result && result.providers !== undefined
      ? result.providers
      : []
  const app = providers.find((p) => p.capability.name === 'personal-device-app')
  if (app === undefined) throw new Error('provider missing')
  const rows = () => new StayStore(records).overlapping(PHONE, 0, T0 + 24 * HOUR)
  return { app: app.provider as IPersonalDeviceAppProvider, rows, locales }
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  })
  vi.setSystemTime(T0)
  personalDeviceRegistry.addDevice(handle)
})
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose()
  personalDeviceRegistry.removeDevice(PHONE)
  vi.useRealTimers()
})

describe('the stays wired in the addon', () => {
  it('a report whose trail the history took saves the closed stay', async () => {
    const w = await boot('en')
    const report = await w.app.report({
      deviceId: PHONE,
      installationId: 'inst-1',
      locations: [],
      caller,
    } as never)
    expect(report).toEqual({ accepted: true })
    await vi.advanceTimersByTimeAsync(STAY_RUN_DELAY_MS)
    await vi.waitFor(async () => expect(await w.rows()).toHaveLength(1))
  })

  it('the hourly pass saves the stays of a phone that did not report since the start', async () => {
    const w = await boot('en')
    await vi.advanceTimersByTimeAsync(STAY_ADDRESS_PASS_MS)
    await vi.waitFor(async () => expect(await w.rows()).toHaveLength(1))
  })

  it("asks the address in the hub's language, also one the UI does not ship", async () => {
    const w = await boot('de')
    await vi.advanceTimersByTimeAsync(STAY_ADDRESS_PASS_MS)
    await vi.waitFor(async () =>
      expect((await w.rows())[0]?.body).toMatchObject({
        addressState: 'found',
        addressLanguage: 'de',
      }),
    )
    expect(w.locales).toEqual(['de'])
  })
})
