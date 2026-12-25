/**
 * Devices without a valid integration: the report, and the repair that follows it (D1259). Over real
 * sqlite rows and a real integration registry, through the cap methods and the events of the hub.
 */
import { type Alert, EventCategory, type IntegrationInstanceDescription } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REPORT_FIRST_MS } from '../ownership-repair.js'
import {
  CONNECTION,
  DIRECT,
  makeOwnerWorld,
  type OwnerWorld,
  SERVICES,
} from './device-owner-world.js'
import { readDeviceRows } from './settings-store-api.js'

const CAST = 'provider-cast'
const OTHER = 'provider-other'

/** Recorders (a connection) and single cameras (the addon's own default) in one addon. */
const MIXED: IntegrationInstanceDescription = {
  ...DIRECT,
  canTest: true,
  kind: 'hub',
  kinds: [
    { id: 'hub', label: 'Recorder', functionCap: 'device-provider' },
    {
      id: 'default',
      label: 'Cameras',
      functionCap: 'device-provider',
      canTest: false,
      creatable: false,
    },
  ],
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
})

async function reportOf(w: OwnerWorld) {
  const report = await w.h.provider.ownershipReport()
  if (report.status !== 'answered') throw new Error(report.reason)
  return report
}

async function repair(w: OwnerWorld, addonId?: string) {
  const result = await w.h.provider.repairOwnership(addonId === undefined ? {} : { addonId })
  if (result.status !== 'answered') throw new Error(result.reason)
  return result
}

/** What a device row says besides whose it is. */
async function rowsWithoutOwner(w: OwnerWorld) {
  return (await readDeviceRows(w.h.settingsStore)).map(({ integrationId: _owner, ...row }) => row)
}

function logged(w: OwnerWorld, level: 'debug' | 'info' | 'warn', text: string): number {
  return vi.mocked(w.logger[level]).mock.calls.filter(([message]) => message.includes(text)).length
}

const bootHub = (w: OwnerWorld): void => w.h.emitBusEvent(EventCategory.SystemBoot, {})

/** Boot once for the first report, then let its day pass. */
async function afterFirstReport(w: OwnerWorld): Promise<void> {
  bootHub(w)
  await vi.waitFor(() => expect(logged(w, 'info', 'first report')).toBe(1))
  vi.setSystemTime(Date.now() + REPORT_FIRST_MS)
}

describe('the report', () => {
  it('names each device, why, and what would be done, and writes nothing', async () => {
    const w = await makeOwnerWorld({ [CAST]: 'Cast' })
    w.addon(CAST, DIRECT)
    const tv = await w.register(CAST, 'tv-1')
    const child = await w.register(CAST, 'tv-1:volume', tv)
    await vi.waitFor(() => expect(logged(w, 'info', 'first report')).toBe(1))
    const before = await readDeviceRows(w.h.settingsStore)
    const report = await reportOf(w)
    expect(report).toEqual({
      status: 'answered',
      repairsFrom: expect.any(Number),
      checked: 1,
      owned: 0,
      byDeclaration: [],
      issues: [
        {
          deviceId: tv,
          name: 'tv-1',
          addonId: CAST,
          problem: 'unowned',
          integrationId: null,
          repair: { kind: 'create', name: 'Cast' },
        },
      ],
    })
    expect(await readDeviceRows(w.h.settingsStore)).toEqual(before)
    expect(await w.integrations.listIntegrations()).toEqual([])
    expect(await w.ownerOf(child)).toBeUndefined()
  })

  it('an addon that declares no integration for its devices is not a fault, and gets none', async () => {
    const w = await makeOwnerWorld()
    w.addon(CAST, SERVICES)
    await w.register(CAST, 'phone-1')
    await w.register(CAST, 'phone-2')
    expect(await reportOf(w)).toMatchObject({
      checked: 2,
      owned: 0,
      byDeclaration: [{ addonId: CAST, devices: 2 }],
      issues: [],
    })
    expect(await repair(w)).toMatchObject({ assigned: [], left: [] })
    expect(await w.integrations.listIntegrations()).toEqual([])
  })

  it('a row that was reserved and never registered is not a device', async () => {
    const w = await makeOwnerWorld()
    w.addon(CAST, DIRECT)
    await w.h.provider.allocateDeviceId({ addonId: CAST, stableId: 'half-added' })
    expect(await reportOf(w)).toMatchObject({ checked: 0, issues: [] })
  })
})

describe('the repair', () => {
  it('creates the one default integration of the addon for its devices, children included', async () => {
    const w = await makeOwnerWorld({ [CAST]: 'Cast' })
    w.addon(CAST, DIRECT)
    const one = await w.register(CAST, 'tv-1')
    const child = await w.register(CAST, 'tv-1:volume', one)
    const two = await w.register(CAST, 'tv-2')
    const result = await repair(w)
    const rows = await w.integrations.listIntegrations()
    expect(rows.map((row) => row.name)).toEqual(['Cast'])
    const id = rows[0]?.id
    expect(result.assigned).toEqual([one, two].map((deviceId) => ({ deviceId, integrationId: id })))
    expect(await Promise.all([one, child, two].map(w.ownerOf))).toEqual([id, id, id])
    expect(w.logger.info).toHaveBeenCalledWith(
      expect.stringContaining('was given its integration'),
      expect.objectContaining({ tags: { deviceId: one, integrationId: id } }),
    )
  })

  it('changes the owner and nothing else, and a second run changes nothing', async () => {
    const w = await makeOwnerWorld()
    w.addon(CAST, DIRECT)
    const only = await w.integrations.createIntegration({ addonId: CAST, name: 'Living room' })
    const tv = await w.register(CAST, 'tv-1')
    await w.h.settings.writeDeviceStore(tv, { host: '192.0.2.10' })
    await w.h.settings.writeDeviceRuntimeState(tv, { on: true })
    const before = await rowsWithoutOwner(w)
    await repair(w)
    expect(await w.ownerOf(tv)).toBe(only.id)
    expect(await rowsWithoutOwner(w)).toEqual(before)
    expect(await w.h.settings.readDeviceStore(tv)).toEqual({ host: '192.0.2.10' })
    expect(await w.h.settings.readDeviceRuntimeState(tv)).toEqual({ on: true })

    const writes = w.h.settingsStore.writes.length
    expect(await repair(w)).toEqual({ status: 'answered', assigned: [], failed: [], left: [] })
    expect(w.h.settingsStore.writes).toHaveLength(writes)
  })

  it('two integrations: the device is left as it is and reported', async () => {
    const w = await makeOwnerWorld()
    w.addon(CAST, DIRECT)
    await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    await w.integrations.createIntegration({ addonId: CAST, name: 'Two' })
    const tv = await w.register(CAST, 'tv-1')
    const { assigned, left } = await repair(w)
    expect(assigned).toEqual([])
    expect(left).toMatchObject([
      { deviceId: tv, repair: { kind: 'none', reason: 'several-integrations' } },
    ])
    expect(await w.ownerOf(tv)).toBeUndefined()
  })

  it('one recorder in an addon that also has single cameras: it could be of either', async () => {
    const w = await makeOwnerWorld()
    w.addon(CAST, MIXED)
    await w.integrations.createIntegration({ addonId: CAST, name: 'NVR', info: { kind: 'hub' } })
    const camera = await w.register(CAST, 'cam-1')
    expect((await repair(w)).left).toMatchObject([{ repair: { reason: 'connection-or-single' } }])
    expect(await w.ownerOf(camera)).toBeUndefined()
  })

  it('an integration the addon has not read yet is unknown, not one that can take the device', async () => {
    const w = await makeOwnerWorld()
    const fake = w.addon(CAST, MIXED)
    const row = await w.integrations.createIntegration({ addonId: CAST, name: 'Maybe' })
    fake.unread = { ids: [row.id], silently: false }
    await w.register(CAST, 'cam-1')
    expect((await repair(w)).left).toMatchObject([{ repair: { reason: 'addon-not-ready' } }])
  })

  it('an addon that needs an account: its only one takes the device, and none is invented', async () => {
    const w = await makeOwnerWorld()
    w.addon(CAST, CONNECTION)
    const lamp = await w.register(CAST, 'lamp-1')
    expect((await repair(w)).left).toMatchObject([{ repair: { reason: 'needs-integration' } }])
    expect(await w.integrations.listIntegrations()).toEqual([])
    const account = await w.integrations.createIntegration({ addonId: CAST, name: 'Account' })
    await repair(w)
    expect(await w.ownerOf(lamp)).toBe(account.id)
  })

  it('an integration that no longer exists is reported, and replaced by the only one left', async () => {
    const w = await makeOwnerWorld()
    w.addon(CAST, DIRECT)
    const gone = await w.integrations.createIntegration({ addonId: CAST, name: 'Gone' })
    const tv = await w.adopt(CAST, 'tv-1', gone.id)
    await w.integrations.deleteIntegration(gone.id)
    const next = await w.integrations.createIntegration({ addonId: CAST, name: 'Next' })
    expect((await reportOf(w)).issues).toMatchObject([
      { deviceId: tv.id, problem: 'gone', integrationId: gone.id, repair: { kind: 'assign' } },
    ])
    await repair(w)
    expect(await w.ownerOf(tv.id)).toBe(next.id)
  })

  it.each([
    ['an account', CONNECTION, 'account'],
    ['the only recorder or default of an addon with both', MIXED, 'default'],
  ])('a device of a deleted integration never goes to %s that is left', async (_case, description, kind) => {
    const w = await makeOwnerWorld()
    w.addon(CAST, description)
    const gone = await w.integrations.createIntegration({
      addonId: CAST,
      name: 'B',
      info: { kind },
    })
    const lamp = await w.adopt(CAST, 'lamp-1', gone.id)
    await w.integrations.deleteIntegration(gone.id)
    await w.integrations.createIntegration({ addonId: CAST, name: 'A', info: { kind } })
    expect((await repair(w)).left).toMatchObject([
      { deviceId: lamp.id, problem: 'gone', repair: { reason: 'connection-gone' } },
    ])
    expect(await w.ownerOf(lamp.id)).toBe(gone.id)
  })

  it('limited to devices without an integration, one whose integration is gone is not touched', async () => {
    const w = await makeOwnerWorld()
    w.addon(CAST, DIRECT)
    const gone = await w.integrations.createIntegration({ addonId: CAST, name: 'Gone' })
    const old = await w.adopt(CAST, 'tv-old', gone.id)
    await w.integrations.deleteIntegration(gone.id)
    const only = await w.integrations.createIntegration({ addonId: CAST, name: 'Only' })
    const tv = await w.register(CAST, 'tv-1')
    expect(await w.h.provider.repairOwnership({ addonId: CAST, unownedOnly: true })).toMatchObject({
      assigned: [{ deviceId: tv, integrationId: only.id }],
      left: [],
    })
    expect(await w.ownerOf(old.id)).toBe(gone.id)
  })

  it('an integration of another addon is reported and never replaced', async () => {
    const w = await makeOwnerWorld()
    w.addon(CAST, DIRECT)
    const theirs = await w.integrations.createIntegration({ addonId: OTHER, name: 'Theirs' })
    await w.integrations.createIntegration({ addonId: CAST, name: 'Mine' })
    const tv = await w.register(CAST, 'tv-1')
    await w.h.settingsStore.backend.updateWhere({
      collection: 'device-manager:devices',
      filter: { where: { deviceId: tv } },
      data: { integrationId: theirs.id },
    })
    vi.setSystemTime(Date.now() + 60 * 60_000)
    expect((await repair(w)).left).toMatchObject([
      { deviceId: tv, problem: 'foreign', repair: { reason: 'other-addon' } },
    ])
    expect(await w.ownerOf(tv)).toBe(theirs.id)
  })

  it('devices composed under the integration of another addon are owned', async () => {
    const w = await makeOwnerWorld()
    const blocks = await w.integrations.createIntegration({
      addonId: 'core-blocks',
      name: 'Blocks',
    })
    w.addon('composer', DIRECT)
    await w.adopt('composer', 'composed-2', blocks.id)
    w.addon('core-block-1f0c', DIRECT)
    await w.adopt('core-block-1f0c', 'made-1', blocks.id)
    expect(await reportOf(w)).toMatchObject({ checked: 2, owned: 2, issues: [] })
  })
})

describe('what cannot be known writes nothing', () => {
  it('integrations that cannot be read', async () => {
    const w = await makeOwnerWorld()
    w.addon(CAST, DIRECT)
    const tv = await w.register(CAST, 'tv-1')
    w.unreadable.current = true
    expect(await w.h.provider.ownershipReport()).toMatchObject({ status: 'unreadable' })
    expect(await w.h.provider.repairOwnership({})).toMatchObject({ status: 'unreadable' })
    w.unreadable.current = false
    expect(await w.integrations.listIntegrations()).toEqual([])
    expect(await w.ownerOf(tv)).toBeUndefined()
    // Not a report the hub may act on later either.
    expect((await reportOf(w)).repairsFrom).toBeNull()
  })

  it.each([
    [
      'installed and not started',
      { [CAST]: ['device-provider', 'integration-instances'] },
      'addon-not-ready',
    ],
    ['installed, its manifest not known', {}, 'addon-not-ready'],
  ])('an addon %s', async (_case, addonCapabilities, reason) => {
    const w = await makeOwnerWorld({ [CAST]: 'Cast' }, undefined, { addonCapabilities })
    await w.integrations.createIntegration({ addonId: CAST, name: 'Mine' })
    const tv = await w.register(CAST, 'tv-1')
    expect((await repair(w)).left).toMatchObject([{ deviceId: tv, repair: { reason } }])
    expect(await w.ownerOf(tv)).toBeUndefined()
  })

  it('an addon that is not installed', async () => {
    const w = await makeOwnerWorld()
    await w.register(CAST, 'tv-1')
    expect((await repair(w)).left).toMatchObject([{ repair: { reason: 'addon-not-installed' } }])
  })

  it('an installed addon whose manifest has no integrations declares its devices have none', async () => {
    const w = await makeOwnerWorld({ [CAST]: 'Cast' }, undefined, {
      addonCapabilities: { [CAST]: ['device-provider'] },
    })
    await w.register(CAST, 'tv-1')
    expect(await reportOf(w)).toMatchObject({
      byDeclaration: [{ addonId: CAST, devices: 1 }],
      issues: [],
    })
  })

  it('a device that is being added is left to its add', async () => {
    const w = await makeOwnerWorld()
    const cast = w.addon(CAST, DIRECT)
    cast.dropsIntegration = true
    let during: unknown
    cast.afterCreate = async () => {
      during = (await reportOf(w)).issues
    }
    await w.adopt(CAST, 'tv-1')
    expect(during).toMatchObject([{ repair: { reason: 'being-added' } }])
    expect(await reportOf(w)).toMatchObject({ owned: 1, issues: [] })
  })
})

describe('by itself', () => {
  it('reports first and repairs a day later, on the next thing that happens', async () => {
    const w = await makeOwnerWorld()
    w.addon(CAST, DIRECT)
    const only = await w.integrations.createIntegration({ addonId: CAST, name: 'Mine' })
    const registered = Date.now()
    const tv = await w.register(CAST, 'tv-1')
    await vi.waitFor(() => expect(logged(w, 'info', 'first report')).toBe(1))
    const { repairsFrom } = await reportOf(w)
    if (repairsFrom === null) throw new Error('the first report was not recorded')
    expect(repairsFrom).toBeGreaterThanOrEqual(registered + REPORT_FIRST_MS)
    expect(repairsFrom).toBeLessThanOrEqual(Date.now() + REPORT_FIRST_MS)

    // `waitFor` moves the clock: a minute is left to it.
    vi.setSystemTime(repairsFrom - 60_000)
    bootHub(w)
    await vi.waitFor(() => expect(logged(w, 'debug', 'the first report stands')).toBeGreaterThan(0))
    expect(await w.ownerOf(tv)).toBeUndefined()

    vi.setSystemTime(repairsFrom)
    bootHub(w)
    await vi.waitFor(async () => expect(await w.ownerOf(tv)).toBe(only.id))
  })

  it('an addon that comes up during the wait gets its devices into the logged report, once', async () => {
    const w = await makeOwnerWorld({ [CAST]: 'Cast' })
    const tv = await w.register(CAST, 'tv-1')
    const said = () =>
      vi
        .mocked(w.logger.info)
        .mock.calls.filter(([message]) => message.includes('a device has no valid integration'))
        .map(([, extra]) => extra)
    await vi.waitFor(() =>
      expect(said()).toMatchObject([{ meta: { repair: { reason: 'addon-not-ready' } } }]),
    )
    w.addon(CAST, DIRECT)
    const up = { capName: 'integration-instances', state: 'ready' }
    w.h.emitBusEvent(EventCategory.SystemReadyState, up)
    await vi.waitFor(() =>
      expect(said()).toMatchObject([
        {},
        { tags: { deviceId: tv }, meta: { repair: { kind: 'create' } } },
      ]),
    )
    const passes = logged(w, 'debug', 'the first report stands')
    w.h.emitBusEvent(EventCategory.SystemReadyState, up)
    await vi.waitFor(() =>
      expect(logged(w, 'debug', 'the first report stands')).toBeGreaterThan(passes),
    )
    expect(said()).toHaveLength(2)
    expect(await w.ownerOf(tv)).toBeUndefined()
  })

  it('a restart during the wait neither ends it nor starts it over', async () => {
    const w = await makeOwnerWorld()
    w.addon(CAST, DIRECT)
    const only = await w.integrations.createIntegration({ addonId: CAST, name: 'Mine' })
    const tv = await w.register(CAST, 'tv-1')
    await vi.waitFor(() => expect(logged(w, 'info', 'first report')).toBe(1))
    const { repairsFrom } = await reportOf(w)
    if (repairsFrom === null) throw new Error('the first report was not recorded')

    vi.setSystemTime(repairsFrom - 60_000)
    const again = await makeOwnerWorld({}, undefined, { restartOf: w })
    again.addon(CAST, DIRECT)
    bootHub(again)
    await vi.waitFor(() =>
      expect(logged(again, 'debug', 'the first report stands')).toBeGreaterThan(0),
    )
    expect((await reportOf(again)).repairsFrom).toBe(repairsFrom)
    expect(await again.ownerOf(tv)).toBeUndefined()

    vi.setSystemTime(repairsFrom)
    bootHub(again)
    await vi.waitFor(async () => expect(await again.ownerOf(tv)).toBe(only.id))
  })

  it('an administrator who asks for the repair ends the wait; one addon repaired does not', async () => {
    const w = await makeOwnerWorld()
    w.addon(CAST, DIRECT)
    await repair(w, CAST)
    expect((await reportOf(w)).repairsFrom).toBeNull()
    await repair(w)
    expect((await reportOf(w)).repairsFrom).toBe(Date.now())
  })

  it.each([
    [
      'an addon coming up',
      EventCategory.SystemReadyState,
      { capName: 'integration-instances', state: 'ready' },
    ],
    ['integrations changing', EventCategory.IntegrationInstancesChanged, {}],
  ])('%s asks for a pass', async (_case, category, data) => {
    const w = await makeOwnerWorld({ [CAST]: 'Cast' })
    const tv = await w.register(CAST, 'tv-1')
    await afterFirstReport(w)
    w.addon(CAST, DIRECT)
    w.h.emitBusEvent(category, data)
    await vi.waitFor(async () => expect(await w.ownerOf(tv)).toBeDefined())
  })

  it('a device registered without an integration asks for a pass', async () => {
    const w = await makeOwnerWorld()
    w.addon(CAST, DIRECT)
    await repair(w)
    const tv = await w.register(CAST, 'tv-1')
    await vi.waitFor(async () => expect(await w.ownerOf(tv)).toBeDefined())
  })

  it('a device nothing can be said about raises one alert, closed once it has an owner', async () => {
    const alerts = new Map<string, Alert>()
    const w = await makeOwnerWorld({ [CAST]: 'Cast' }, undefined, { alerts })
    w.addon(CAST, DIRECT)
    const one = await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    await w.integrations.createIntegration({ addonId: CAST, name: 'Two' })
    const tv = await w.register(CAST, 'tv-1')
    await afterFirstReport(w)
    bootHub(w)
    const id = `device-owner-missing:${CAST}`
    await vi.waitFor(() => expect(alerts.get(id)?.status).toBe('active'))
    const raisedAt = alerts.get(id)?.createdAt
    vi.setSystemTime(Date.now() + 1000)
    bootHub(w)
    await repair(w)
    expect(alerts.get(id)?.createdAt).toBe(raisedAt)
    expect(logged(w, 'warn', 'stays without a valid integration')).toBe(1)

    await w.h.provider.moveToIntegration({ deviceId: tv, integrationId: one.id })
    bootHub(w)
    await vi.waitFor(() => expect(alerts.get(id)?.status).toBe('completed'))
  })
})
