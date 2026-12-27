import {
  createRecordsAccess,
  EventCategory,
  type IIntegrationInstancesProvider,
  type ICalendarsProvider,
  type ICalendarSourceProvider,
  type ProviderRegistration,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import CalendarsAddon from '../calendars.addon.js'

const WINDOW = { startMs: Date.UTC(2020, 0, 1), endMs: Date.UTC(2030, 0, 1) }

function quietLogger(): Record<string, unknown> {
  const noop = (): void => {}
  const logger: Record<string, unknown> = { info: noop, warn: noop, error: noop, debug: noop }
  logger['child'] = () => logger
  logger['withTags'] = () => logger
  return logger
}

/** Boots the addon the way the kernel does and feeds its own calendar-source back as the registry would. */
interface Booted {
  readonly calendars: ICalendarsProvider
  readonly instances: IIntegrationInstancesProvider
  readonly registered: readonly string[]
  /** Every event the addon emitted, in order. */
  readonly emitted: readonly EmittedEvent[]
}

interface EmittedEvent {
  readonly category: string
  readonly data: unknown
}

async function boot(): Promise<Booted> {
  const world = makeRecordsWorld()
  await world.provider.init()
  const records = createRecordsAccess({
    owner: 'calendars',
    transport: world.transportFor('calendars'),
    secrets: null,
  })
  const sources: [string, ICalendarSourceProvider][] = []
  const emitted: EmittedEvent[] = []
  const addon = new CalendarsAddon()
  const result = await addon.initialize({
    api: { settingsStore: {} },
    records,
    capabilities: {
      listProviders: () => [],
      getCollectionEntries: (name: string) => (name === 'calendar-source' ? sources : []),
    },
    logger: quietLogger(),
    eventBus: { emit: (event: EmittedEvent) => void emitted.push(event) },
    addonConfig: {},
    kernel: {},
    settings: {
      readAddonStore: async () => ({}),
      writeAddonStore: async () => {},
      readDeviceStore: async () => ({}),
      writeDeviceStore: async () => {},
      setSection: async () => {},
    },
    id: 'calendars',
    dataDir: '/tmp',
  } as never)
  const providers: readonly ProviderRegistration[] =
    result !== undefined && 'providers' in result && result.providers !== undefined
      ? result.providers
      : []
  for (const reg of providers) {
    if (reg.capability.name === 'calendar-source') {
      sources.push(['calendars', reg.provider as ICalendarSourceProvider])
    }
  }
  const aggregator = providers.find((p) => p.capability.name === 'calendars')
  const instances = providers.find((p) => p.capability.name === 'integration-instances')
  if (aggregator === undefined || instances === undefined) throw new Error('provider missing')
  return {
    calendars: aggregator.provider as ICalendarsProvider,
    instances: instances.provider as IIntegrationInstancesProvider,
    registered: providers.map((p) => p.capability.name),
    emitted,
  }
}

describe('CalendarsAddon — imported calendars wiring', () => {
  it('importCalendarEvents reaches the store and listEvents serves the stamped events once', async () => {
    const { calendars, instances, registered, emitted } = await boot()
    expect(registered).toEqual(
      expect.arrayContaining(['calendars', 'calendar-source', 'integration-instances']),
    )
    const { id: instanceId } = await instances.createInstance({ name: 'Rifiuti' })
    const result = await calendars.importCalendarEvents({
      instanceId,
      rows: [
        { date: '2026-12-07', title: 'Plastica' },
        { date: '2026-02-31', title: 'Bad' },
      ],
    })
    expect(result).toEqual({ imported: 1, rejected: 1 })
    // An import is a change the hub made itself: whoever reads the calendar service is woken.
    expect(emitted).toContainEqual(
      expect.objectContaining({
        category: EventCategory.ServiceChanged,
        data: { service: 'calendars', item: `calendars:${instanceId}` },
      }),
    )
    const events = await calendars.listEvents(WINDOW)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      title: 'Plastica',
      calendarId: `calendars:${instanceId}`,
    })
    const list = await calendars.listCalendars()
    expect(list.filter((c) => c.id === `calendars:${instanceId}`)).toHaveLength(1)
    expect(list.find((c) => c.id === `calendars:${instanceId}`)).toMatchObject({
      source: 'imported',
      providerAddonId: 'calendars',
    })
  })
})
