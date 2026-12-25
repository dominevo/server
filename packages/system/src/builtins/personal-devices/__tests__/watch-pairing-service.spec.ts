/**
 * The watch pairing grant end to end, on the real store and the real service (planning#1282):
 * who may ask, what a redeem creates, what it mints, and that every refusal reads the same.
 *
 * Disarm checks:
 *   - drop the `deviceBinding` check in `create` → "a device credential cannot mint a grant" fails;
 *   - drop the kind check → "only a phone" fails;
 *   - change the old watch before the mint → "replaceDeviceId adopts" and "a mint that fails on adoption" fail;
 *   - run `redeemNow` without the `writes` queue → "two concurrent grants" fails;
 *   - make `consume` not delete → "two concurrent redeems" fails;
 *   - pass `force: false` to the mint → "mints a fresh credential" fails;
 *   - skip the owner check on the replaced watch → "another user's watch" fails;
 *   - skip `removeDevice` on a failed mint → "a failed mint leaves no device" fails.
 */
import type { CapCaller, DeviceTokenMintResult, PersonalDeviceKind } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { PersonalDeviceHandle } from '../personal-device-ports.js'
import { WatchPairingService, type WatchPairingPorts } from '../watch/watch-pairing-service.js'
import { WatchPairingStore } from '../watch/watch-pairing-store.js'

const T0 = 1_800_000_000_000
const logger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: vi.fn(),
  withTags: vi.fn(),
}

interface FakeDevice extends PersonalDeviceHandle {
  installationId: string
  pairedWith: number | null
  kind: PersonalDeviceKind
  readonly userId: string
}

function harness(
  mint: () => DeviceTokenMintResult = () => ({ status: 'ok', token: 'tok', expiresAt: T0 + 1000 }),
) {
  const devices = new Map<number, FakeDevice>()
  const owners = new Map<number, string>()
  const removed: number[] = []
  const minted: { deviceId: number; ownerUserId: string; force: boolean }[] = []
  let nextId = 200
  const fake = (
    deviceId: number,
    kind: PersonalDeviceKind,
    userId: string,
    installationId: string,
    pairedWith: number | null,
  ): FakeDevice => {
    const device: FakeDevice = {
      deviceId,
      kind,
      userId,
      installationId,
      pairedWith,
      snapshot: () => ({
        installationId: device.installationId,
        userId,
        name: 'n',
        kind: device.kind,
        model: 'm',
        appVersion: '1',
        lastReportAt: null,
        pairedWith: device.pairedWith,
        positionAccess: null,
      }),
      refreshInfo: async () => {},
      rebind: async () => {},
      repointPairedWith: async () => {},
      pairWith: async (phoneId, installationId) => {
        device.pairedWith = phoneId
        device.installationId = installationId
      },
      dropFormerOwnerPosition: async () => false,
      applyReport: async () => ({
        trail: 'none',
        locationsIgnored: null,
        locationsApplied: 0,
        locationsSorted: false,
        newReadings: [],
      }),
    }
    devices.set(deviceId, device)
    owners.set(deviceId, userId)
    return device
  }
  const store = new WatchPairingStore(() => T0)
  const ports: WatchPairingPorts = {
    logger,
    store,
    now: () => T0,
    handles: () => [...devices.values()],
    handle: (id) => devices.get(id) ?? null,
    ownerOf: async (id) => owners.get(id) ?? null,
    createDevice: async (input, userId, pairedWith) => {
      const id = nextId++
      return fake(id, input.kind, userId, input.installationId, pairedWith)
    },
    setOwner: async (id, userId) => {
      owners.set(id, userId)
    },
    removeDevice: async (id) => {
      removed.push(id)
      devices.delete(id)
    },
    mint: async (input) => {
      minted.push(input)
      return mint()
    },
    hub: async () => ({
      hubId: 'hub-1',
      hubName: 'Home',
      mediaBase: { public: 'https://hub.example', local: 'http://192.0.2.5:4443' },
    }),
  }
  const service = new WatchPairingService(ports)
  fake(7, 'phone', 'alice', 'inst-phone', null)
  fake(8, 'tablet', 'alice', 'inst-tablet', null)
  return { service, store, devices, owners, removed, minted, fake }
}

const ALICE: CapCaller = { userId: 'alice', isAdmin: false }
const REDEEM = {
  installationId: 'inst-watch',
  name: 'Watch',
  model: 'Watch7,1',
  osName: 'watchOS',
  osVersion: '11',
  appVersion: '1.0',
}

async function grantFor(h: ReturnType<typeof harness>): Promise<string> {
  const made = await h.service.create({ caller: ALICE, deviceId: 7, installationId: 'inst-phone' })
  return made.grant
}

describe('createWatchPairing', () => {
  it('a device credential cannot mint a grant', async () => {
    const h = harness()
    await expect(
      h.service.create({
        caller: { ...ALICE, deviceBinding: 7 },
        deviceId: 7,
        installationId: 'inst-phone',
      }),
    ).rejects.toThrow(/signed-in session/)
  })

  it('only the caller phone, on its installation, and three at a time', async () => {
    const h = harness()
    const ask = (deviceId: number, installationId: string, caller: CapCaller = ALICE) =>
      h.service.create({ caller, deviceId, installationId })
    await expect(ask(8, 'inst-tablet')).rejects.toThrow(/paired through one of your own phones/)
    await expect(ask(7, 'inst-phone', { userId: 'bob', isAdmin: false })).rejects.toThrow(
      /belongs to another user/,
    )
    await expect(ask(7, 'other')).rejects.toThrow(/another installation/)
    await expect(ask(99, 'x')).rejects.toThrow(/not found/)
    for (let i = 0; i < 3; i += 1) await ask(7, 'inst-phone')
    await expect(ask(7, 'inst-phone')).rejects.toThrow(/Too many pending/)
  })

  it('cancel withdraws the grant, so the watch is refused', async () => {
    const h = harness()
    const made = await h.service.create({
      caller: ALICE,
      deviceId: 7,
      installationId: 'inst-phone',
    })
    expect(h.service.cancel({ caller: ALICE, pairingId: made.pairingId })).toEqual({
      cancelled: true,
    })
    expect(await h.service.redeem({ ...REDEEM, grant: made.grant })).toEqual({ status: 'invalid' })
  })
})

describe('redeem', () => {
  it('creates a watch for the owner paired with the phone and mints a fresh credential', async () => {
    const h = harness()
    const out = await h.service.redeem({ ...REDEEM, grant: await grantFor(h) })
    if (out.status !== 'paired') throw new Error(`expected paired, got ${out.status}`)
    expect(out.result).toMatchObject({
      hubId: 'hub-1',
      hubName: 'Home',
      mediaBase: { public: 'https://hub.example', local: 'http://192.0.2.5:4443' },
      credential: { token: 'tok', expiresAt: T0 + 1000, refreshAfter: T0 + 500 },
    })
    const watch = h.devices.get(out.result.deviceId)
    expect(watch).toMatchObject({ kind: 'watch', pairedWith: 7, userId: 'alice' })
    expect(h.owners.get(out.result.deviceId)).toBe('alice')
    expect(h.minted).toEqual([{ deviceId: out.result.deviceId, ownerUserId: 'alice', force: true }])
  })

  it('a grant redeems once, and an unknown one reads the same', async () => {
    const h = harness()
    const grant = await grantFor(h)
    expect((await h.service.redeem({ ...REDEEM, grant })).status).toBe('paired')
    expect(await h.service.redeem({ ...REDEEM, grant })).toEqual({ status: 'invalid' })
    expect(await h.service.redeem({ ...REDEEM, grant: 'dwp_nope' })).toEqual({ status: 'invalid' })
  })

  it('replaceDeviceId adopts the existing watch of that owner and supersedes its tokens through the new mint', async () => {
    const h = harness()
    h.fake(50, 'watch', 'alice', 'inst-old', 7)
    const out = await h.service.redeem({
      ...REDEEM,
      grant: await grantFor(h),
      replaceDeviceId: 50,
    })
    if (out.status !== 'paired') throw new Error('expected paired')
    expect(out.result.deviceId).toBe(50)
    // One mint supersedes the old credential (the service holds no revoke: it would end the new token too).
    expect(h.minted).toEqual([{ deviceId: 50, ownerUserId: 'alice', force: true }])
    expect(h.devices.get(50)?.installationId).toBe('inst-watch')
    expect(h.devices.size).toBe(3)
  })

  it('a mint that fails on adoption leaves the old watch as it was, with its credential', async () => {
    const h = harness(() => ({ status: 'refused', reason: 'mint-failed' }))
    h.fake(50, 'watch', 'alice', 'inst-old', 7)
    const out = await h.service.redeem({
      ...REDEEM,
      grant: await grantFor(h),
      replaceDeviceId: 50,
    })
    expect(out).toEqual({ status: 'failed' })
    expect(h.removed).toEqual([])
    expect(h.devices.get(50)?.installationId).toBe('inst-old')
    expect(h.devices.get(50)?.pairedWith).toBe(7)
  })

  it('two concurrent redeems of one grant: exactly one pairs', async () => {
    const h = harness()
    const grant = await grantFor(h)
    const outs = await Promise.all([
      h.service.redeem({ ...REDEEM, grant }),
      h.service.redeem({ ...REDEEM, grant, installationId: 'inst-other' }),
    ])
    expect(outs.map((o) => o.status).toSorted()).toEqual(['invalid', 'paired'])
    expect(h.minted).toHaveLength(1)
  })

  it('two concurrent grants for one installation create one watch, the second adopts it', async () => {
    const h = harness()
    const first = await grantFor(h)
    const second = await grantFor(h)
    const outs = await Promise.all([
      h.service.redeem({ ...REDEEM, grant: first }),
      h.service.redeem({ ...REDEEM, grant: second }),
    ])
    const ids = outs.map((o) => (o.status === 'paired' ? o.result.deviceId : -1))
    expect(ids[0]).toBe(ids[1])
    expect([...h.devices.values()].filter((d) => d.kind === 'watch')).toHaveLength(1)
  })

  it("refuses another user's watch, and a replace target that is not a watch", async () => {
    const h = harness()
    h.fake(51, 'watch', 'bob', 'inst-bob', null)
    expect(
      await h.service.redeem({ ...REDEEM, grant: await grantFor(h), replaceDeviceId: 51 }),
    ).toEqual({ status: 'invalid' })
    expect(
      await h.service.redeem({ ...REDEEM, grant: await grantFor(h), replaceDeviceId: 8 }),
    ).toEqual({ status: 'invalid' })
    expect(h.minted).toEqual([])
  })

  it('the phone gone, or rebound, voids the grant', async () => {
    const gone = harness()
    const goneGrant = await grantFor(gone)
    gone.devices.delete(7)
    expect(await gone.service.redeem({ ...REDEEM, grant: goneGrant })).toEqual({
      status: 'invalid',
    })
    const rebound = harness()
    const reboundGrant = await grantFor(rebound)
    await rebound.devices.get(7)?.pairWith(0, 'another-installation')
    expect(await rebound.service.redeem({ ...REDEEM, grant: reboundGrant })).toEqual({
      status: 'invalid',
    })
  })

  it('a failed mint leaves no device behind', async () => {
    const h = harness(() => ({ status: 'refused', reason: 'mint-failed' }))
    const out = await h.service.redeem({ ...REDEEM, grant: await grantFor(h) })
    expect(out).toEqual({ status: 'failed' })
    expect(h.removed).toEqual([200])
    expect(h.devices.has(200)).toBe(false)
  })
})

describe('refresh', () => {
  it('serves only a watch of its owner and reports rotation or freshness', async () => {
    const h = harness(() => ({ status: 'fresh', expiresAt: T0 + 9 }))
    const watch = h.fake(60, 'watch', 'alice', 'w', 7)
    expect(await h.service.refresh(60, 'alice')).toEqual({ status: 'fresh', expiresAt: T0 + 9 })
    expect(await h.service.refresh(60, 'bob')).toEqual({ status: 'refused' })
    expect(await h.service.refresh(7, 'alice')).toEqual({ status: 'refused' })
    expect(h.minted.every((m) => !m.force)).toBe(true)
    expect(watch.deviceId).toBe(60)
  })
})
