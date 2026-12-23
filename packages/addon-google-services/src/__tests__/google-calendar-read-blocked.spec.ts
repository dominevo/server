import { type IScopedLogger, makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { googleBrokersEntryKind, googleCalendarsEntryKind } from '../broker-record-kinds.js'
import {
  buildGoogleCalendarInstances,
  rememberCalendarName,
  selectedCalendarNames,
  selectedStampedIds,
} from '../google-calendar-instances.js'
import {
  createGoogleCalendarSource,
  type GoogleCalendarAccountView,
  type GoogleCalendarApi,
} from '../google-calendar-source.js'

const SECRET_ADDRESS = 'person@example.com'
const RAW_ERROR = `Google Calendar API 503: backend host calendar-internal.example.net failed for ${SECRET_ADDRESS}`

const silentLogger = (lines: string[] = []): IScopedLogger => {
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: (message, ctx) => {
      lines.push(`${message} ${JSON.stringify(ctx ?? {})}`)
    },
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

function apiOf(overrides: Partial<GoogleCalendarApi> = {}): GoogleCalendarApi {
  return {
    insertEvent: async () => ({ id: 'unused' }),
    patchEvent: async () => ({ id: 'unused' }),
    deleteEvent: async () => undefined,
    getEvent: async () => ({ id: 'unused' }),
    moveEvent: async () => ({ id: 'unused' }),
    listCalendars: async () => [
      { id: 'work@g', summary: 'Work', accessRole: 'owner' },
      { id: 'home@g', summary: 'Home', accessRole: 'owner' },
    ],
    listEvents: async () => [],
    ...overrides,
  }
}

function account(
  brokerId: string,
  over: Partial<GoogleCalendarAccountView> = {},
): GoogleCalendarAccountView {
  return { brokerId, connected: true, canWriteEvents: true, api: apiOf(), ...over }
}

async function world() {
  const w = makeInMemoryRecords('google-services')
  await w.records.declare({ brokers: googleBrokersEntryKind, calendars: googleCalendarsEntryKind })
  const instances = buildGoogleCalendarInstances(w.records, {
    catalog: async () => [],
    onChanged: async () => undefined,
    testAccount: async () => ({ ok: true, detail: 'ok' }),
  })
  await instances.createInstance({
    id: 'cal_a',
    name: 'Work calendar',
    values: { accountId: 'google_001', calendarId: 'work@g' },
  })
  await instances.createInstance({
    id: 'cal_b',
    name: 'Other account',
    values: { accountId: 'google_002', calendarId: 'home@g' },
  })
  return { w, instances }
}

describe('a configured Google calendar whose events cannot be read stays listed (planning#1474)', () => {
  it('an account that needs a sign-in keeps its row with the state, not writable, and the other account is unaffected', async () => {
    const { instances } = await world()
    const rows = await instances.listResolved()
    const source = createGoogleCalendarSource({
      logger: silentLogger(),
      accounts: () => [account('google_001', { connected: false }), account('google_002')],
      selectedCalendarIds: (b) => selectedStampedIds(rows).get(b) ?? new Map(),
      knownCalendarNames: (b) => selectedCalendarNames(rows, b),
    })
    const listed = await source.listCalendars()
    const blocked = listed.find((c) => c.id === 'google_001:work@g')
    expect(blocked).toMatchObject({
      id: 'google_001:work@g',
      instanceId: 'cal_a',
      name: 'Work calendar',
      source: 'addon',
      enabled: true,
      writes: [],
      writesBlocked: { reason: 'reconnect-required' },
      readBlocked: { reason: 'sign-in-required' },
    })
    const fine = listed.find((c) => c.id === 'google_002:home@g')
    expect(fine?.readBlocked).toBeUndefined()
    expect(fine?.name).toBe('Home')
    expect(
      await source.listEvents({ calendarIds: ['google_001:work@g'], startMs: 0, endMs: 1 }),
    ).toEqual([])
  })

  it('a calendar saved before the name was kept has no such field and is listed by its own name', async () => {
    const { instances, w } = await world()
    const rows = await instances.listResolved()
    for (const row of rows) expect(row.body).not.toHaveProperty('calendarName')
    expect(selectedCalendarNames(rows, 'google_001').get('google_001:work@g')).toBe('Work calendar')
    expect(await rememberCalendarName(w.records, 'cal_a', 'Work')).toBe(true)
    const named = selectedCalendarNames(await instances.listResolved(), 'google_001')
    expect(named.get('google_001:work@g')).toBe('Work')
  })

  it('the name survives a restart: it is persisted on the calendar record on the first good read', async () => {
    const { instances, w } = await world()
    const live = createGoogleCalendarSource({
      logger: silentLogger(),
      accounts: () => [account('google_001'), account('google_002')],
      selectedCalendarIds: (b) => selectedStampedIds(rowsNow).get(b) ?? new Map(),
      knownCalendarNames: (b) => selectedCalendarNames(rowsNow, b),
      rememberCalendarName: async (instanceId, name) => {
        await rememberCalendarName(w.records, instanceId, name)
      },
    })
    let rowsNow = await instances.listResolved()
    await live.listCalendars()

    // A restarted hub reads the records again; the account now needs a sign-in.
    rowsNow = await instances.listResolved()
    const restarted = createGoogleCalendarSource({
      logger: silentLogger(),
      accounts: () => [account('google_001', { connected: false }), account('google_002')],
      selectedCalendarIds: (b) => selectedStampedIds(rowsNow).get(b) ?? new Map(),
      knownCalendarNames: (b) => selectedCalendarNames(rowsNow, b),
    })
    const blocked = (await restarted.listCalendars()).find((c) => c.id === 'google_001:work@g')
    expect(blocked?.name).toBe('Work')
    expect(blocked?.readBlocked?.reason).toBe('sign-in-required')
  })

  it('a transient failure is unreachable, names nothing from the provider error, and recovers', async () => {
    const { instances } = await world()
    const rows = await instances.listResolved()
    const lines: string[] = []
    let failing = true
    const source = createGoogleCalendarSource({
      logger: silentLogger(lines),
      accounts: () => [
        account('google_001', {
          api: apiOf({
            listCalendars: async () => {
              if (failing) throw new Error(RAW_ERROR)
              return [{ id: 'work@g', summary: 'Work', accessRole: 'owner' }]
            },
          }),
        }),
        account('google_002'),
      ],
      selectedCalendarIds: (b) => selectedStampedIds(rows).get(b) ?? new Map(),
      knownCalendarNames: (b) => selectedCalendarNames(rows, b),
    })
    const during = await source.listCalendars()
    const blocked = during.find((c) => c.id === 'google_001:work@g')
    expect(blocked?.readBlocked?.reason).toBe('unreachable')
    expect(blocked?.writes).toEqual([])
    expect(blocked?.writesBlocked).toBeUndefined()
    const published = JSON.stringify(during)
    expect(published).not.toContain(SECRET_ADDRESS)
    expect(published).not.toContain('calendar-internal')
    expect(published).not.toContain('503')
    expect(during.find((c) => c.id === 'google_002:home@g')?.readBlocked).toBeUndefined()
    expect(lines.join('\n')).toContain('calendar-internal.example.net')

    failing = false
    const after = await source.listCalendars()
    expect(after.find((c) => c.id === 'google_001:work@g')?.readBlocked).toBeUndefined()
    expect(after).toHaveLength(2)
  })

  it('a failure that is the account being marked needs-sign-in reads sign-in-required, not unreachable', async () => {
    const { instances } = await world()
    const rows = await instances.listResolved()
    let signedIn = true
    const source = createGoogleCalendarSource({
      logger: silentLogger(),
      accounts: () => [
        account('google_001', {
          connected: signedIn,
          api: apiOf({
            listCalendars: async () => {
              signedIn = false
              throw new Error('invalid_grant')
            },
          }),
        }),
      ],
      selectedCalendarIds: (b) => selectedStampedIds(rows).get(b) ?? new Map(),
      knownCalendarNames: (b) => selectedCalendarNames(rows, b),
    })
    const [only] = await source.listCalendars()
    expect(only?.readBlocked?.reason).toBe('sign-in-required')
  })

  it('a disabled calendar is not listed, and a calendar deleted from an answering account is omitted as before', async () => {
    const { instances } = await world()
    await instances.toProvider().setInstanceEnabled({ id: 'cal_a', enabled: false })
    const rows = await instances.listResolved()
    const down = createGoogleCalendarSource({
      logger: silentLogger(),
      accounts: () => [account('google_001', { connected: false }), account('google_002')],
      selectedCalendarIds: (b) => selectedStampedIds(rows).get(b) ?? new Map(),
      knownCalendarNames: (b) => selectedCalendarNames(rows, b),
    })
    expect((await down.listCalendars()).map((c) => c.id)).toEqual(['google_002:home@g'])

    const gone = createGoogleCalendarSource({
      logger: silentLogger(),
      accounts: () => [
        account('google_002', {
          api: apiOf({ listCalendars: async () => [{ id: 'other@g', summary: 'Other' }] }),
        }),
      ],
      selectedCalendarIds: (b) => selectedStampedIds(rows).get(b) ?? new Map(),
      knownCalendarNames: (b) => selectedCalendarNames(rows, b),
    })
    expect(await gone.listCalendars()).toEqual([])
  })

  it('an address-shaped summary is never remembered nor shown while blocked; the fallback is the record name, then a neutral one', async () => {
    const { instances, w } = await world()
    await instances.createInstance({
      id: 'cal_c',
      name: SECRET_ADDRESS,
      values: { accountId: 'google_003', calendarId: 'primary' },
    })
    const primary = (summary: string) =>
      apiOf({ listCalendars: async () => [{ id: 'primary', summary, accessRole: 'owner' }] })
    let rows = await instances.listResolved()
    const remembered: string[] = []
    const live = createGoogleCalendarSource({
      logger: silentLogger(),
      accounts: () => [account('google_003', { api: primary(SECRET_ADDRESS) })],
      selectedCalendarIds: (b) => selectedStampedIds(rows).get(b) ?? new Map(),
      knownCalendarNames: (b) => selectedCalendarNames(rows, b),
      rememberCalendarName: async (instanceId, name) => {
        remembered.push(name)
        await rememberCalendarName(w.records, instanceId, name)
      },
    })
    await live.listCalendars()
    expect(remembered).toEqual([])
    rows = await instances.listResolved()
    expect(rows.find((r) => r.id === 'cal_c')?.body.calendarName).toBeUndefined()

    const blockedSource = (selection: typeof rows) =>
      createGoogleCalendarSource({
        logger: silentLogger(),
        accounts: () => [account('google_003', { connected: false })],
        selectedCalendarIds: (b) => selectedStampedIds(selection).get(b) ?? new Map(),
        knownCalendarNames: (b) => selectedCalendarNames(selection, b),
      })
    // The record's own name is an address too: neutral name.
    const neutral = await blockedSource(rows).listCalendars()
    expect(neutral[0]?.name).toBe('Google calendar')
    expect(JSON.stringify(neutral)).not.toContain(SECRET_ADDRESS)

    await instances.updateInstance({ id: 'cal_c', name: 'Family', values: {} })
    rows = await instances.listResolved()
    expect((await blockedSource(rows).listCalendars())[0]?.name).toBe('Family')
  })

  it('does not ask the store again when the remembered name already matches', async () => {
    const { instances } = await world()
    const rows = await instances.listResolved()
    const calls: string[] = []
    const source = createGoogleCalendarSource({
      logger: silentLogger(),
      accounts: () => [account('google_001')],
      selectedCalendarIds: (b) => selectedStampedIds(rows).get(b) ?? new Map(),
      knownCalendarNames: () => new Map([['google_001:work@g', 'Work']]),
      rememberCalendarName: async (instanceId) => {
        calls.push(instanceId)
      },
    })
    await source.listCalendars()
    expect(calls).toEqual([])
  })
})
