/**
 * What a phone leaves behind when it is folded into another record of the same phone
 * (planning#1301): mutes, do-not-disturb, doorbell call lists and watches follow the survivor, and a
 * second pass finds nothing left to move.
 */
import type { IScopedLogger, PersonalDeviceKind } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { DoorbellCallSettingsStore } from '../call/doorbell-call-settings.js'
import { PhoneMuteStore } from '../notify/phone-mutes.js'
import type { PersonalDeviceHandle, PersonalDeviceSnapshot } from '../personal-device-ports.js'
import { type PhoneRepointDeps, withPhoneRepoint } from '../phone-repoint.js'
import { WalkieDndStore } from '../walkie/walkie-dnd-store.js'

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}
const FROM = 11
const TO = 22
const WATCH = 33
const DOORBELL = 44
const NOW = 1_000

function backend() {
  const blobs = new Map<number, Record<string, unknown>>()
  return {
    blobs,
    readDeviceStoreBatch: async (ids: readonly number[]) =>
      new Map(ids.map((id) => [id, blobs.get(id) ?? {}] as const)),
    listDeviceStoreIds: async () => [...blobs.keys()],
    writeDeviceStore: async (id: number, patch: Record<string, unknown>) => {
      const next = { ...blobs.get(id), ...patch }
      for (const [key, value] of Object.entries(next)) if (value === undefined) delete next[key]
      blobs.set(id, next)
    },
  }
}

function handle(
  deviceId: number,
  over: Partial<PersonalDeviceSnapshot> = {},
  kind: PersonalDeviceKind = 'phone',
) {
  let snapshot: PersonalDeviceSnapshot
  const repoint = vi.fn(async (phoneId: number) => {
    snapshot = { ...snapshot, pairedWith: phoneId }
  })
  snapshot = {
    installationId: 'i',
    userId: 'u1',
    name: 'n',
    kind,
    model: 'm',
    appVersion: '',
    lastReportAt: null,
    pairedWith: null,
    positionAccess: null,
    ...over,
  }
  const live: PersonalDeviceHandle = {
    deviceId,
    snapshot: () => snapshot,
    refreshInfo: async () => undefined,
    rebind: async () => undefined,
    pairWith: async () => undefined,
    repointPairedWith: repoint,
    dropFormerOwnerPosition: async () => false,
    applyReport: async () => {
      throw new Error('not used')
    },
  }
  return { live, repoint }
}

const noStays = { moveTo: async () => 'none' as const }

async function world(
  handles: readonly ReturnType<typeof handle>[],
  stays: PhoneRepointDeps['stays'] = noStays,
  ownership: PhoneRepointDeps['ownership'] = async () => ({ userId: 'u1', since: null }),
) {
  const settings = backend()
  const mutes = new PhoneMuteStore({ settings, logger, now: () => NOW })
  const dnd = new WalkieDndStore({ settings, logger })
  const callLists = new DoorbellCallSettingsStore({ settings, logger })
  await callLists.load()
  await mutes.load()
  await dnd.load()
  const hook = withPhoneRepoint(
    { onDeviceRemoved: async () => ({ counts: {} }), listDeviceData: async () => [] },
    {
      logger,
      handles: () => handles.map((h) => h.live),
      handle: (id) => handles.find((h) => h.live.deviceId === id)?.live ?? null,
      mutes,
      dnd,
      callLists,
      stays,
      ownership,
    },
  )
  return { settings, mutes, dnd, callLists, hook }
}

const failing = async (): Promise<readonly number[]> => {
  throw new Error('down')
}
const run = { fromDeviceId: FROM, toDeviceId: TO, dryRun: false }
const standard = () => [handle(FROM), handle(TO)]

describe('phone re-point', () => {
  it('joins the mutes on the survivor, the longer one winning, and leaves none on the duplicate', async () => {
    const w = await world(standard())
    await w.mutes.set(FROM, 'g1', { mode: 'forever' })
    await w.mutes.set(FROM, 'g2', { mode: 'until', until: NOW + 100 })
    await w.mutes.set(TO, 'g2', { mode: 'until', until: NOW + 900 })
    const out = await w.hook.repointDeviceReferences(run)
    expect(out.read).toBe('ok')
    expect(out.references.map((r) => [r.kind, r.outcome])).toEqual([
      ['notification-mute', 'merged'],
    ])
    expect(w.mutes.readAt(TO, 'g1').muted).toBe(true)
    expect(w.mutes.readAt(TO, 'g2')).toMatchObject({ muted: true, until: NOW + 900 })
    expect(w.mutes.readAt(FROM, 'g1').muted).toBe(false)
    expect(w.settings.blobs.get(FROM)?.['groupMutes']).toBeUndefined()
  })

  it('moves the saved stays to the survivor, and only says so on a dry run', async () => {
    const moveTo = vi.fn(async () => 'merged' as const)
    const w = await world(standard(), { moveTo })
    const dry = await w.hook.repointDeviceReferences({ ...run, dryRun: true })
    expect(moveTo).toHaveBeenLastCalledWith(FROM, TO, true, null)
    expect(dry.references.map((r) => [r.label, r.outcome])).toEqual([
      ['saved stays', 'would-repoint'],
    ])
    const out = await w.hook.repointDeviceReferences(run)
    expect(moveTo).toHaveBeenLastCalledWith(FROM, TO, false, null)
    expect(out.references.map((r) => [r.label, r.outcome])).toEqual([['saved stays', 'merged']])
  })

  it('refuses two records whose CURRENT owners differ, whoever registered them', async () => {
    const moveTo = vi.fn(async () => 'merged' as const)
    const w = await world(standard(), { moveTo }, async (id) => ({
      userId: id === FROM ? 'alice' : 'bob',
      since: null,
    }))
    const out = await w.hook.repointDeviceReferences(run)
    expect(out.references.map((r) => r.outcome)).toEqual(['cannot-repoint'])
    expect(moveTo).not.toHaveBeenCalled()
  })

  it('an owner that cannot be read is a failed read, and moves nothing', async () => {
    const moveTo = vi.fn(async () => 'merged' as const)
    const w = await world(standard(), { moveTo }, async () => {
      throw new Error('down')
    })
    expect(await w.hook.repointDeviceReferences(run)).toMatchObject({
      read: 'failed',
      references: [],
    })
    expect(moveTo).not.toHaveBeenCalled()
  })

  it('tells the stays from when the phone had its owner', async () => {
    const moveTo = vi.fn(async () => 'merged' as const)
    const w = await world(standard(), { moveTo }, async (id) => ({
      userId: 'u1',
      since: id === FROM ? 500 : null,
    }))
    await w.hook.repointDeviceReferences(run)
    expect(moveTo).toHaveBeenLastCalledWith(FROM, TO, false, 500)
  })

  it('moves the do-not-disturb only when the survivor has none of its own', async () => {
    const w = await world(standard())
    await w.dnd.set(FROM, true)
    const out = await w.hook.repointDeviceReferences(run)
    expect(out.references.map((r) => r.outcome)).toEqual(['repointed'])
    expect(w.dnd.isDnd(TO)).toBe(true)
    expect(w.dnd.hasOwn(FROM)).toBe(false)
    const second = await world(standard())
    await second.dnd.set(FROM, true)
    await second.dnd.set(TO, false)
    await second.hook.repointDeviceReferences(run)
    expect(second.dnd.isDnd(TO)).toBe(false)
  })

  it('moves the doorbell call entries, naming the survivor once and keeping its mode', async () => {
    const w = await world(standard())
    await w.callLists.write(DOORBELL, {
      cameraId: 5,
      entries: [
        { recipient: `device:${FROM}`, mode: 'call' },
        { recipient: 'user:u1', mode: 'call' },
      ],
    })
    await w.callLists.write(DOORBELL + 1, {
      cameraId: 6,
      entries: [
        { recipient: `device:${FROM}`, mode: 'call' },
        { recipient: `device:${TO}`, mode: 'notification' },
      ],
    })
    const out = await w.hook.repointDeviceReferences(run)
    expect(out.references.map((r) => r.outcome).sort()).toEqual(['merged', 'repointed'])
    const first = w.callLists.read(DOORBELL)
    expect(first.kind === 'set' && first.setting.entries).toEqual([
      { recipient: `device:${TO}`, mode: 'call' },
      { recipient: 'user:u1', mode: 'call' },
    ])
    const second = w.callLists.read(DOORBELL + 1)
    expect(second.kind === 'set' && second.setting.entries).toEqual([
      { recipient: `device:${TO}`, mode: 'notification' },
    ])
  })

  it('points the watches of the duplicate at the survivor', async () => {
    const watch = handle(WATCH, { pairedWith: FROM }, 'watch')
    const other = handle(55, { pairedWith: 99 }, 'watch')
    const w = await world([...standard(), watch, other])
    const out = await w.hook.repointDeviceReferences(run)
    expect(out.references.map((r) => r.outcome)).toEqual(['repointed'])
    expect(watch.repoint).toHaveBeenCalledWith(TO)
    expect(other.repoint).not.toHaveBeenCalled()
  })

  it('a dry run reports every move and writes nothing', async () => {
    const watch = handle(WATCH, { pairedWith: FROM }, 'watch')
    const w = await world([...standard(), watch])
    await w.mutes.set(FROM, 'g1', { mode: 'forever' })
    await w.dnd.set(FROM, true)
    const out = await w.hook.repointDeviceReferences({ ...run, dryRun: true })
    expect(out.references.map((r) => r.outcome)).toEqual([
      'would-repoint',
      'would-repoint',
      'would-repoint',
    ])
    expect(w.mutes.readAt(FROM, 'g1').muted).toBe(true)
    expect(watch.repoint).not.toHaveBeenCalled()
  })

  it('a second pass finds nothing left to move', async () => {
    const w = await world([...standard(), handle(WATCH, { pairedWith: FROM }, 'watch')])
    await w.mutes.set(FROM, 'g1', { mode: 'forever' })
    await w.dnd.set(FROM, true)
    await w.hook.repointDeviceReferences(run)
    const again = await w.hook.repointDeviceReferences({ ...run, dryRun: true })
    expect(again.references.filter((r) => r.outcome === 'would-repoint')).toEqual([])
  })

  it.each([
    [
      'two records nobody owns, registered by two users',
      [handle(FROM), handle(TO, { userId: 'u2' })],
    ],
    ['a watch as the duplicate', [handle(FROM, {}, 'watch'), handle(TO)]],
    ['a target that is no personal device', [handle(FROM)]],
  ])('refuses %s and moves nothing', async (_name, handles) => {
    const w = await world(handles, noStays, async () => ({ userId: null, since: null }))
    await w.mutes.set(FROM, 'g1', { mode: 'forever' })
    const out = await w.hook.repointDeviceReferences(run)
    expect(out.references.map((r) => r.outcome)).toEqual(['cannot-repoint'])
    expect(w.mutes.readAt(FROM, 'g1').muted).toBe(true)
  })

  it('has nothing to say about a device that is no personal device', async () => {
    const w = await world([])
    const out = await w.hook.repointDeviceReferences(run)
    expect(out).toEqual({ read: 'ok', error: null, references: [] })
  })

  it('a doorbell store that has not answered is a failed read, never "nothing"', async () => {
    const settings = backend()
    const down = { ...settings, listDeviceStoreIds: failing }
    const callLists = new DoorbellCallSettingsStore({ settings: down, logger })
    const hook = withPhoneRepoint(
      { onDeviceRemoved: async () => ({ counts: {} }), listDeviceData: async () => [] },
      {
        logger,
        handles: () => standard().map((h) => h.live),
        handle: (id) => standard().find((h) => h.live.deviceId === id)?.live ?? null,
        mutes: new PhoneMuteStore({ settings, logger, now: () => NOW }),
        dnd: new WalkieDndStore({ settings, logger }),
        callLists,
        stays: noStays,
        ownership: async () => ({ userId: 'u1', since: null }),
      },
    )
    expect((await hook.repointDeviceReferences(run)).read).toBe('failed')
  })

  it('a mute mirror that has not loaded is a failed read: the duplicate keeps its mutes', async () => {
    const settings = backend()
    await settings.writeDeviceStore(FROM, { groupMutes: { g1: { until: null } } })
    const down = { ...settings, listDeviceStoreIds: failing }
    const callLists = new DoorbellCallSettingsStore({ settings, logger })
    await callLists.load()
    const dnd = new WalkieDndStore({ settings, logger })
    await dnd.load()
    const hook = withPhoneRepoint(
      { onDeviceRemoved: async () => ({ counts: {} }), listDeviceData: async () => [] },
      {
        logger,
        handles: () => standard().map((h) => h.live),
        handle: (id) => standard().find((h) => h.live.deviceId === id)?.live ?? null,
        mutes: new PhoneMuteStore({ settings: down, logger, now: () => NOW }),
        dnd,
        callLists,
        stays: noStays,
        ownership: async () => ({ userId: 'u1', since: null }),
      },
    )
    const out = await hook.repointDeviceReferences(run)
    expect(out.read).toBe('failed')
    expect(settings.blobs.get(FROM)?.['groupMutes']).toBeDefined()
  })

  it('a do-not-disturb mirror that has not loaded is a failed read', async () => {
    const settings = backend()
    await settings.writeDeviceStore(FROM, { walkieDnd: true })
    const down = { ...settings, listDeviceStoreIds: failing }
    const callLists = new DoorbellCallSettingsStore({ settings, logger })
    await callLists.load()
    const mutes = new PhoneMuteStore({ settings, logger, now: () => NOW })
    await mutes.load()
    const hook = withPhoneRepoint(
      { onDeviceRemoved: async () => ({ counts: {} }), listDeviceData: async () => [] },
      {
        logger,
        handles: () => standard().map((h) => h.live),
        handle: (id) => standard().find((h) => h.live.deviceId === id)?.live ?? null,
        mutes,
        dnd: new WalkieDndStore({ settings: down, logger }),
        callLists,
        stays: noStays,
        ownership: async () => ({ userId: 'u1', since: null }),
      },
    )
    const out = await hook.repointDeviceReferences(run)
    expect(out.read).toBe('failed')
    expect(settings.blobs.get(FROM)?.['walkieDnd']).toBe(true)
  })

  it('a fold asks the mirror to load once more, and goes on when that answers', async () => {
    const settings = backend()
    await settings.writeDeviceStore(FROM, { groupMutes: { g1: { until: null } } })
    const mutes = new PhoneMuteStore({ settings, logger, now: () => NOW })
    await expect(mutes.merge(FROM, TO, true)).resolves.toBe('repointed')
  })

  it('a mirror whose both load attempts failed stays unloaded', async () => {
    const settings = {
      ...backend(),
      listDeviceStoreIds: async () => {
        throw new Error('down')
      },
    }
    const mutes = new PhoneMuteStore({ settings, logger, now: () => NOW })
    await mutes.load()
    await expect(mutes.merge(FROM, TO, true)).rejects.toThrow(/not loaded/)
  })
})
