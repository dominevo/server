import type { CapCaller, WalkieWake } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { WalkieService, type WalkieDevice, type WalkieTalkCamera } from '../walkie/walkie-service.js'
import { WalkieSessions } from '../walkie/walkie-sessions.js'
import type { WalkieWakeResult } from '../walkie/walkie-wake.js'
import { spyLogger } from './push-test-support.js'

const caller: CapCaller = { userId: 'u1', isAdmin: false }

const DEVICES: WalkieDevice[] = [
  { deviceId: 1, name: 'My phone', userId: 'u1', form: 'phone' },
  { deviceId: 2, name: 'Anna phone', userId: 'u2', form: 'phone' },
  { deviceId: 3, name: 'Luca phone', userId: 'u3', form: 'phone' },
  { deviceId: 4, name: 'Old Android', userId: 'u3', form: 'phone' },
  { deviceId: 5, name: 'My watch', userId: 'u1', form: 'watch' },
]

function rig(options: { dnd?: number[]; noTransport?: number[]; failWake?: boolean; noPlane?: boolean; rateLimited?: number[]; talk?: WalkieTalkCamera[] } = {}) {
  const dnd = new Set(options.dnd ?? [])
  const noTransport = new Set(options.noTransport ?? [])
  const logger = spyLogger()
  let n = 0
  let tokens = 0
  const sessions = new WalkieSessions({
    now: () => 1_000,
    newId: () => `s${++n}`,
    logger,
  })
  const wakes: { deviceId: number; wake: WalkieWake }[] = []
  const service = new WalkieService({
    logger,
    now: () => 1_000,
    newToken: () => `lt${++tokens}`,
    sessions,
    dnd: {
      isDnd: (id) => dnd.has(id),
      set: async (id, value) => {
        if (value) dnd.add(id)
        else dnd.delete(id)
      },
    },
    waker: {
      canWake: async (id) => !noTransport.has(id),
      wake: async (deviceId, wake): Promise<WalkieWakeResult> => {
        wakes.push({ deviceId, wake })
        if (options.rateLimited?.includes(deviceId) === true) {
          return { status: 'skipped', reason: 'rate-limited' }
        }
        return options.failWake === true
          ? { status: 'skipped', reason: 'no-transport' }
          : { status: 'woken', endpoints: ['voip'] }
      },
    },
    assertCaller: vi.fn(async () => undefined),
    devices: () => DEVICES,
    talkCameras: async () => options.talk ?? [],
    ownerName: async (userId) => `owner-${userId}`,
    groups: async () => [
      {
        id: 'g-family',
        name: 'Family',
        config: {
          members: [
            { targetId: 'dominevo-app-1' },
            { targetId: 'dominevo-app-2' },
            { targetId: 'dominevo-app-3' },
          ],
        },
      },
      { id: 'g-empty', name: 'Empty', config: { members: [{ targetId: 'dominevo-app-1' }] } },
    ],
    planeAvailable: () => options.noPlane !== true,
    planeBase: async () => 'https://hub.example.com/',
    addonId: 'provider-personal-devices',
  })
  const start = (target: Parameters<WalkieService['start']>[0]['target'], deviceId = 1) =>
    service.start({ deviceId, installationId: 'inst', target, caller })
  return { service, sessions, wakes, logger, start, dnd }
}

describe('walkie targets', () => {
  it('lists the other devices with their availability, the groups, and the caller dnd', async () => {
    const { service, dnd } = rig({ dnd: [2], noTransport: [4] })
    dnd.add(1)
    const result = await service.targets({ deviceId: 1, installationId: 'inst', caller })
    expect(result.dnd).toBe(true)
    expect(result.devices).toEqual([
      { deviceId: 2, name: 'Anna phone', form: 'phone', ownerName: 'owner-u2', available: false, reason: 'dnd' },
      { deviceId: 3, name: 'Luca phone', form: 'phone', ownerName: 'owner-u3', available: true },
      {
        deviceId: 4,
        name: 'Old Android',
        form: 'phone',
        ownerName: 'owner-u3',
        available: false,
        reason: 'no-transport',
      },
      { deviceId: 5, name: 'My watch', form: 'watch', ownerName: 'owner-u1', available: true },
    ])
    expect(result.groups).toEqual([{ groupId: 'g-family', name: 'Family', memberCount: 2 }])
  })
})

describe('walkie talk targets', () => {
  it('lists the intercom cameras the port returns; an offline one is unavailable with its reason', async () => {
    const { service } = rig({
      talk: [
        { deviceId: 70, name: 'Front door', online: true },
        { deviceId: 71, name: 'Garage', online: false },
      ],
    })
    const result = await service.targets({ deviceId: 1, installationId: 'inst', caller })
    expect(result.talk).toEqual([
      { deviceId: 70, name: 'Front door', kind: 'camera', available: true },
      { deviceId: 71, name: 'Garage', kind: 'camera', available: false, reason: 'offline' },
    ])
  })

  it('a watch is a wakeable target: a start to it opens a session and wakes it', async () => {
    const { start, wakes } = rig()
    expect(await start({ kind: 'device', deviceId: 5 })).toMatchObject({ ok: true, woken: 1 })
    expect(wakes.map((w) => w.deviceId)).toEqual([5])
  })
})

describe('walkie start, the review round', () => {
  it('a wake that did not leave gives its listen token back: it cannot open a listener', async () => {
    const { start, sessions } = rig({ rateLimited: [3] })
    const result = await start({ kind: 'group', groupId: 'g-family' })
    expect(result).toMatchObject({ ok: true, woken: 1, skipped: [{ deviceId: 3, reason: 'rate-limited' }] })
    // lt1 went to device 2 (woken), lt2 to device 3 (skipped).
    expect(sessions.redeemListenToken('s1', 'lt2')).toBeNull()
    expect(sessions.redeemListenToken('s1', 'lt1')).toBe(2)
  })

  it('names the relay budget as its own skip reason, never no-transport', async () => {
    const { start } = rig({ rateLimited: [2] })
    expect(await start({ kind: 'device', deviceId: 2 })).toEqual({ ok: false, refused: 'unavailable' })
  })

  it('refuses a start while the sender already holds a live floor', async () => {
    const { start } = rig()
    expect(await start({ kind: 'device', deviceId: 2 })).toMatchObject({ ok: true })
    expect(await start({ kind: 'device', deviceId: 3 })).toEqual({ ok: false, refused: 'busy' })
  })

  it('refuses no-transport when the hub serves no audio plane, and takes no floor', async () => {
    const { start, wakes, sessions } = rig({ noPlane: true })
    expect(await start({ kind: 'device', deviceId: 2 })).toEqual({ ok: false, refused: 'no-transport' })
    expect(wakes).toHaveLength(0)
    expect(sessions.get('s1')).toBeNull()
  })
})

describe('walkie start', () => {
  it('grants the floor on a device and wakes it with a one-shot listen token', async () => {
    const { start, wakes } = rig()
    const result = await start({ kind: 'device', deviceId: 2 })
    expect(result).toMatchObject({
      ok: true,
      codec: 'g711-ulaw-8k',
      frameMs: 20,
      woken: 1,
      skipped: [],
      sendUrl: 'https://hub.example.com/addon/provider-personal-devices/walkie/s1/send',
    })
    expect(wakes).toHaveLength(1)
    expect(wakes[0]?.wake).toMatchObject({
      sessionId: 's1',
      from: { deviceId: 1, name: 'My phone' },
      target: { kind: 'device' },
      listenToken: 'lt1',
      listenUrl: 'https://hub.example.com/addon/provider-personal-devices/walkie/s1/listen',
    })
  })

  it('answers busy to a second start on a held target, and the reply after release works', async () => {
    const { start, service } = rig()
    const first = await start({ kind: 'device', deviceId: 2 })
    expect(await start({ kind: 'device', deviceId: 2 }, 3)).toEqual({ ok: false, refused: 'busy' })
    if (!first.ok) throw new Error('expected the floor')
    await service.release({
      deviceId: 1,
      installationId: 'inst',
      sessionId: first.sessionId,
      caller,
    })
    expect((await start({ kind: 'device', deviceId: 2 }, 3)).ok).toBe(true)
  })

  it('answers unavailable for a device in do-not-disturb, and logs it with the caller device', async () => {
    const { start, wakes, logger } = rig({ dnd: [2] })
    expect(await start({ kind: 'device', deviceId: 2 })).toEqual({
      ok: false,
      refused: 'unavailable',
    })
    expect(wakes).toHaveLength(0)
    expect(logger.info).toHaveBeenCalledWith(
      'walkie start refused',
      expect.objectContaining({ tags: { deviceId: 1 } }),
    )
  })

  it('answers no-transport for a device with no push path and no-target for an unknown one', async () => {
    const { start } = rig({ noTransport: [4] })
    expect(await start({ kind: 'device', deviceId: 4 })).toEqual({
      ok: false,
      refused: 'no-transport',
    })
    expect(await start({ kind: 'device', deviceId: 99 })).toEqual({
      ok: false,
      refused: 'no-target',
    })
    expect(await start({ kind: 'device', deviceId: 1 })).toEqual({
      ok: false,
      refused: 'no-target',
    })
    expect(await start({ kind: 'group', groupId: 'nope' })).toEqual({
      ok: false,
      refused: 'no-target',
    })
    expect(await start({ kind: 'group', groupId: 'g-empty' })).toEqual({
      ok: false,
      refused: 'no-target',
    })
  })

  it('a group skips its do-not-disturb members, reports them, and wakes the rest', async () => {
    const { start, wakes, logger } = rig({ dnd: [2] })
    const result = await start({ kind: 'group', groupId: 'g-family' })
    expect(result).toMatchObject({
      ok: true,
      woken: 1,
      skipped: [{ deviceId: 2, reason: 'dnd' }],
    })
    expect(wakes.map((w) => w.deviceId)).toEqual([3])
    expect(wakes[0]?.wake.target).toEqual({ kind: 'group', groupId: 'g-family', name: 'Family' })
    expect(logger.info).toHaveBeenCalledWith(
      'walkie wake skipped',
      expect.objectContaining({ tags: { deviceId: 2 } }),
    )
  })

  it('a group is unavailable only when EVERY member is skipped', async () => {
    const { start } = rig({ dnd: [2, 3] })
    expect(await start({ kind: 'group', groupId: 'g-family' })).toEqual({
      ok: false,
      refused: 'unavailable',
    })
  })

  it('refuses no-transport and gives the floor back when no wake could leave', async () => {
    const { start } = rig({ failWake: true })
    expect(await start({ kind: 'device', deviceId: 2 })).toEqual({
      ok: false,
      refused: 'no-transport',
    })
    // The floor is free again: the failed start held nothing.
    const retry = rig({ failWake: true })
    await retry.start({ kind: 'device', deviceId: 2 })
    expect((await retry.start({ kind: 'device', deviceId: 2 })).ok).toBe(false)
    expect(retry.sessions.get('s1')).not.toBeNull()
    expect(retry.sessions.endReason('s1')).toBe('released')
  })
})

describe('walkie do-not-disturb', () => {
  it('is set by the device and read back by walkieTargets', async () => {
    const { service } = rig()
    await service.setDnd({ deviceId: 1, installationId: 'inst', dnd: true, caller })
    expect((await service.targets({ deviceId: 1, installationId: 'inst', caller })).dnd).toBe(true)
  })
})
