import {
  createRecordsAccess,
  type CalendarEvent,
  type CalendarInfo,
  type ICalendarsProvider,
  type ICalendarSourceProvider,
  type ProviderRegistration,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { defaultCalendarColor } from '../calendar-color.js'
import CalendarsAddon from '../calendars.addon.js'

function quietLogger(): Record<string, unknown> {
  const noop = (): void => {}
  const logger: Record<string, unknown> = { info: noop, warn: noop, error: noop, debug: noop }
  logger['child'] = () => logger
  logger['withTags'] = () => logger
  return logger
}

const WINDOW = { startMs: Date.UTC(2020, 0, 1), endMs: Date.UTC(2030, 0, 1) }

/** Boots the addon the way the kernel does, with the given calendar sources in the registry. */
async function boot(sources: [string, ICalendarSourceProvider][]): Promise<ICalendarsProvider> {
  const world = makeRecordsWorld()
  await world.provider.init()
  const records = createRecordsAccess({
    owner: 'calendars',
    transport: world.transportFor('calendars'),
    secrets: null,
  })
  const addon = new CalendarsAddon()
  const result = await addon.initialize({
    api: { settingsStore: {} },
    records,
    capabilities: {
      listProviders: () => [],
      getCollectionEntries: (name: string) => (name === 'calendar-source' ? sources : []),
    },
    logger: quietLogger(),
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
  const aggregator = providers.find((p) => p.capability.name === 'calendars')
  if (aggregator === undefined) throw new Error('aggregator missing')
  return aggregator.provider as ICalendarsProvider
}

const noWrites = async (): Promise<never> => {
  throw new Error('unused')
}

function source(
  calendars: () => Promise<readonly CalendarInfo[]>,
  events: () => Promise<readonly CalendarEvent[]>,
): ICalendarSourceProvider {
  return {
    listCalendars: calendars,
    listEvents: events,
    createEvent: noWrites,
    updateEvent: noWrites,
    deleteEvent: noWrites,
  }
}

const OK_ROW: CalendarInfo = {
  id: 'a:ok',
  name: 'Fine',
  source: 'addon',
  enabled: true,
  writes: ['create'],
  instanceId: 'cal_ok',
}
const BLOCKED_ROW: CalendarInfo = {
  id: 'a:down',
  name: 'Work',
  source: 'addon',
  enabled: true,
  writes: [],
  writesBlocked: { reason: 'reconnect-required' },
  readBlocked: { reason: 'sign-in-required', detail: 'needs a new sign-in' },
  instanceId: 'cal_down',
}

describe('CalendarsAddon — a listed calendar whose events cannot be read (planning#1474)', () => {
  it('keeps the blocked row, its state, id and the colour the same id always gets, beside the other calendars', async () => {
    const calendars = await boot([
      [
        'g',
        source(
          async () => [OK_ROW, BLOCKED_ROW],
          async () => [],
        ),
      ],
    ])
    const listed = await calendars.listCalendars()
    const blocked = listed.find((c) => c.id === 'g:a:down')
    expect(blocked).toMatchObject({
      name: 'Work',
      instanceId: 'cal_down',
      enabled: true,
      writes: [],
      writesBlocked: { reason: 'reconnect-required' },
      readBlocked: { reason: 'sign-in-required' },
      defaultColor: defaultCalendarColor('g:a:down'),
      color: defaultCalendarColor('g:a:down'),
      visible: true,
    })
    expect(listed.find((c) => c.id === 'g:a:ok')?.readBlocked).toBeUndefined()
  })

  it('one source failing never empties the others, and a blocked calendar reads as no events from its own source only', async () => {
    const calendars = await boot([
      [
        'g',
        source(
          async () => [OK_ROW, BLOCKED_ROW],
          async () => [
            {
              id: 'e1',
              calendarId: 'a:ok',
              title: 'Dentist',
              startMs: WINDOW.startMs + 1,
              endMs: WINDOW.startMs + 2,
            },
          ],
        ),
      ],
      [
        'broken',
        source(
          async () => {
            throw new Error('down')
          },
          async () => {
            throw new Error('down')
          },
        ),
      ],
    ])
    expect((await calendars.listCalendars()).map((c) => c.id).toSorted()).toEqual([
      'g:a:down',
      'g:a:ok',
    ])
    const events = await calendars.listEvents({ ...WINDOW, calendarIds: ['g:a:ok', 'g:a:down'] })
    expect(events.map((e) => e.calendarId)).toEqual(['g:a:ok'])
  })
})

describe('CalendarsAddon — the series id of an occurrence is stamped like its own id (planning#1501)', () => {
  it('stamps seriesId in the list and leaves a single event without one', async () => {
    const calendars = await boot([
      [
        'g',
        source(
          async () => [OK_ROW],
          async () => [
            {
              id: 'e1_20300101',
              seriesId: 'e1',
              calendarId: 'a:ok',
              title: 'Class',
              startMs: WINDOW.startMs + 1,
              endMs: WINDOW.startMs + 2,
            },
            {
              id: 'e2',
              calendarId: 'a:ok',
              title: 'Dentist',
              startMs: WINDOW.startMs + 3,
              endMs: WINDOW.startMs + 4,
            },
          ],
        ),
      ],
    ])
    const events = await calendars.listEvents({ ...WINDOW })
    expect(events.find((e) => e.id === 'g:e1_20300101')?.seriesId).toBe('g:e1')
    expect(events.find((e) => e.id === 'g:e2')?.seriesId).toBeUndefined()
  })
})
