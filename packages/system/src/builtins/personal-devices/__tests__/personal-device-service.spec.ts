import type {
  CapCaller,
  DeviceRepointInput,
  DeviceRepointReport,
  IScopedLogger,
  PersonalDevicePositionAccess,
  PersonalDeviceRegisterInput,
  PersonalDeviceReportInput,
} from '@dominevo/types'
import { PERSONAL_DEVICE_MIN_REPORT_SPACING_MS } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type {
  PersonalDeviceHandle,
  PersonalDeviceMergePorts,
  PersonalDevicePorts,
  PersonalReportOutcome,
  PushMoveOutcome,
} from '../personal-device-ports.js'
import { PersonalDeviceService } from '../personal-device-service.js'

const T0 = 1_800_000_000_000

const alice: CapCaller = { userId: 'alice', isAdmin: false }
const bob: CapCaller = { userId: 'bob', isAdmin: false }
const root: CapCaller = { userId: 'root', isAdmin: true }

function registration(installationId: string, name = 'Alice phone'): PersonalDeviceRegisterInput {
  return {
    installationId,
    name,
    kind: 'phone',
    model: 'Pixel 9',
    osName: 'Android',
    osVersion: '15',
    appVersion: '1.0.0',
  }
}

type FakeLogger = IScopedLogger & {
  readonly info: ReturnType<typeof vi.fn>
  readonly warn: ReturnType<typeof vi.fn>
}

function logger(): FakeLogger {
  const log = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(),
    withTags: vi.fn(),
  }
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- IScopedLogger test double
  return log as unknown as FakeLogger
}

interface FakeDevice extends PersonalDeviceHandle {
  installationId: string
  readonly userId: string
  lastReportAt: number | null
  readonly applied: PersonalDeviceReportInput[]
  ignoreLocation: boolean
  trail: PersonalReportOutcome['trail']
  positionAccess: PersonalDevicePositionAccess | null
  failRebind: boolean
}

const REQUIRED_OWNERS = [
  'device-manager',
  'core-blocks',
  'pipeline-analytics',
  'core-notifier',
  'provider-personal-devices',
] as const

type RepointAnswer = (input: DeviceRepointInput) => DeviceRepointReport

/** A re-point report in which every required owner answered and nothing is left to move. */
function settledReport(input: DeviceRepointInput): DeviceRepointReport {
  return {
    from: input.fromDeviceId,
    to: input.toDeviceId,
    dryRun: input.dryRun,
    providers: REQUIRED_OWNERS.map((addonId) => ({ addonId, read: 'ok' as const, error: null })),
    references: [],
    settingsLost: [],
    externalIdentityChange: [],
  }
}

interface FakeMerge extends PersonalDeviceMergePorts {
  readonly calls: string[]
  repointAnswer: RepointAnswer
  pushOutcome: PushMoveOutcome
  failRepoint: boolean
}

function fakeMerge(): FakeMerge {
  const merge: FakeMerge = {
    calls: [],
    repointAnswer: settledReport,
    pushOutcome: 'moved',
    failRepoint: false,
    repoint: async (input) => {
      merge.calls.push(`repoint:${input.dryRun ? 'dry' : 'real'}`)
      if (merge.failRepoint) throw new Error('device-manager is down')
      return merge.repointAnswer(input)
    },
    installedAddons: async () => new Set(REQUIRED_OWNERS),
    movePush: async () => {
      merge.calls.push('movePush')
      return merge.pushOutcome
    },
    finishPushMove: async () => {
      merge.calls.push('finishPushMove')
    },
  }
  return merge
}

interface Harness {
  readonly merge: FakeMerge
  readonly service: PersonalDeviceService
  readonly ports: PersonalDevicePorts
  readonly devices: Map<number, FakeDevice>
  readonly owners: Map<number, string>
  readonly removed: number[]
  readonly log: ReturnType<typeof logger>
  clock: { now: number }
}

function harness(): Harness {
  const devices = new Map<number, FakeDevice>()
  const owners = new Map<number, string>()
  const removed: number[] = []
  const log = logger()
  const clock = { now: T0 }
  const merge = fakeMerge()
  let nextId = 100
  const ports: PersonalDevicePorts = {
    trailRecorded: vi.fn(),
    logger: log,
    handles: () => [...devices.values()],
    handle: (id) => devices.get(id) ?? null,
    createDevice: async (input, userId) => {
      const deviceId = nextId++
      const device: FakeDevice = {
        deviceId,
        installationId: input.installationId,
        userId,
        lastReportAt: null,
        applied: [],
        ignoreLocation: false,
        trail: 'recorded',
        positionAccess: null,
        failRebind: false,
        snapshot: () => ({
          installationId: device.installationId,
          userId,
          name: input.name,
          kind: input.kind,
          model: input.model,
          appVersion: input.appVersion,
          lastReportAt: device.lastReportAt,
          pairedWith: null,
          positionAccess: device.positionAccess,
        }),
        refreshInfo: async () => {},
        pairWith: async () => {},
        repointPairedWith: async () => {},
        rebind: async (installationId) => {
          if (device.failRebind) throw new Error('rebind failed')
          device.installationId = installationId
        },
        dropFormerOwnerPosition: async () => false,
        applyReport: async (report, now) => {
          // The real device awaits storage before it records the time of the report.
          await new Promise<void>((resolve) => setImmediate(resolve))
          device.applied.push(report)
          device.lastReportAt = now
          device.positionAccess = report.positionAccess ?? device.positionAccess
          return {
            trail: device.trail,
            locationsIgnored: device.ignoreLocation ? { stale: 2, future: 1 } : null,
            locationsApplied: 4,
            locationsSorted: false,
            newReadings: [],
          }
        },
      }
      devices.set(deviceId, device)
      return device
    },
    ownerOf: async (id) => owners.get(id) ?? null,
    ownerState: async (id) => {
      const userId = owners.get(id)
      if (!devices.has(id)) return { kind: 'unknown' }
      return userId === undefined ? { kind: 'unowned' } : { kind: 'owned', userId }
    },
    delay: async () => {},
    setOwner: async (id, userId) => {
      owners.set(id, userId)
    },
    removeDevice: async (id) => {
      removed.push(id)
      devices.delete(id)
      owners.delete(id)
    },
    now: () => clock.now,
    merge,
  }
  return {
    service: new PersonalDeviceService(ports),
    merge,
    ports,
    devices,
    owners,
    removed,
    log,
    clock,
  }
}

function report(
  deviceId: number,
  installationId: string,
  extra: Partial<PersonalDeviceReportInput> = {},
): PersonalDeviceReportInput {
  return { deviceId, installationId, at: T0, ...extra }
}

describe('register', () => {
  it('logs every registration that reaches the hub, created then refreshed', async () => {
    const h = harness()
    const { deviceId } = await h.service.register({ ...registration('inst-a'), caller: alice })
    await h.service.register({
      ...registration('inst-a'),
      appVersion: '2.0.0',
      caller: alice,
    })
    expect(h.log.info).toHaveBeenCalledWith('personal device registration: device created', {
      tags: { deviceId },
      meta: { outcome: 'created', appVersionFrom: null, appVersionTo: '1.0.0' },
    })
    expect(h.log.info).toHaveBeenCalledWith('personal device registration: info refreshed', {
      tags: { deviceId },
      meta: { outcome: 'matched', appVersionFrom: '1.0.0', appVersionTo: '2.0.0' },
    })
  })

  it('creates a device owned by the caller', async () => {
    const h = harness()
    const { deviceId } = await h.service.register({ ...registration('inst-a'), caller: alice })
    expect(h.owners.get(deviceId)).toBe('alice')
  })

  it('is idempotent for one (installation, user): the same device comes back', async () => {
    const h = harness()
    const first = await h.service.register({ ...registration('inst-a'), caller: alice })
    const second = await h.service.register({ ...registration('inst-a'), caller: alice })
    expect(second.deviceId).toBe(first.deviceId)
    expect(h.devices.size).toBe(1)
  })

  it('claims the matching device whose owner is missing, never a second one (planning#1301)', async () => {
    const h = harness()
    const first = await h.service.register({ ...registration('inst-a'), caller: alice })
    h.owners.delete(first.deviceId)
    const again = await h.service.register({ ...registration('inst-a'), caller: alice })
    expect(again.deviceId).toBe(first.deviceId)
    expect(h.devices.size).toBe(1)
    expect(h.owners.get(first.deviceId)).toBe('alice')
    expect(h.log.warn).toHaveBeenCalledWith(
      expect.stringContaining('claimed'),
      expect.objectContaining({ tags: { deviceId: first.deviceId } }),
    )
  })

  it('refuses to retry, and creates nothing, while the owner cannot be read (planning#1301)', async () => {
    const h = harness()
    const first = await h.service.register({ ...registration('inst-a'), caller: alice })
    const unreadable: PersonalDevicePorts = {
      ...h.ports,
      ownerState: async () => ({ kind: 'unknown' }),
    }
    await expect(
      new PersonalDeviceService(unreadable).register({ ...registration('inst-a'), caller: alice }),
    ).rejects.toThrow(/retry/)
    expect(h.devices.size).toBe(1)
    expect(h.owners.get(first.deviceId)).toBe('alice')
  })

  it('still creates a device when the same installation is owned by another user now', async () => {
    const h = harness()
    const first = await h.service.register({ ...registration('inst-a'), caller: alice })
    h.owners.set(first.deviceId, 'bob')
    const second = await h.service.register({ ...registration('inst-a'), caller: alice })
    expect(second.deviceId).not.toBe(first.deviceId)
  })

  it('gives another user on the same installation a NEW device', async () => {
    const h = harness()
    const mine = await h.service.register({ ...registration('shared-tablet'), caller: alice })
    const theirs = await h.service.register({ ...registration('shared-tablet'), caller: bob })
    expect(theirs.deviceId).not.toBe(mine.deviceId)
    expect(h.owners.get(theirs.deviceId)).toBe('bob')
    expect(h.owners.get(mine.deviceId)).toBe('alice')
  })

  it('gives the new owner of a reassigned device a NEW record, and still takes a report on the old one', async () => {
    const h = harness()
    const old = await h.service.register({ ...registration('inst-a'), caller: alice })
    h.owners.set(old.deviceId, 'bob')
    const own = await h.service.register({ ...registration('inst-a'), caller: bob })
    expect(own.deviceId).not.toBe(old.deviceId)
    expect(
      await h.service.report({ ...old, installationId: 'inst-a', at: T0, caller: bob }),
    ).toEqual({ accepted: true })
  })

  it('serialises two concurrent registrations of one key into one device', async () => {
    const h = harness()
    const [a, b] = await Promise.all([
      h.service.register({ ...registration('inst-a'), caller: alice }),
      h.service.register({ ...registration('inst-a'), caller: alice }),
    ])
    expect(a.deviceId).toBe(b.deviceId)
    expect(h.devices.size).toBe(1)
  })

  it('does not leave an unowned device behind when the owner cannot be set', async () => {
    const h = harness()
    const failing: PersonalDevicePorts = {
      ...h.ports,
      setOwner: async () => {
        throw new Error('device-manager unavailable')
      },
    }
    const service = new PersonalDeviceService(failing)
    await expect(service.register({ ...registration('inst-a'), caller: alice })).rejects.toThrow(
      'device-manager unavailable',
    )
    expect(h.removed).toHaveLength(1)
  })

  it('reports the ORIGINAL failure when the cleanup fails too, and logs the cleanup', async () => {
    const h = harness()
    const failing: PersonalDevicePorts = {
      ...h.ports,
      setOwner: async () => {
        throw new Error('device-manager unavailable')
      },
      removeDevice: async () => {
        throw new Error('remove refused')
      },
    }
    await expect(
      new PersonalDeviceService(failing).register({ ...registration('inst-a'), caller: alice }),
    ).rejects.toThrow('device-manager unavailable')
    expect(h.log.error).toHaveBeenCalledWith(
      expect.stringContaining('removal failed'),
      expect.objectContaining({ tags: { deviceId: 100 } }),
    )
  })
})

describe('register over several records of one phone (planning#1301)', () => {
  async function record(h: Harness, kind: 'phone' | 'watch'): Promise<number> {
    const device = await h.ports.createDevice({ ...registration('inst-a'), kind }, 'alice')
    await h.ports.setOwner(device.deviceId, 'alice')
    return device.deviceId
  }

  async function twoRecords(
    h: Harness,
    kinds: readonly ['phone', 'phone' | 'watch'] = ['phone', 'phone'],
  ): Promise<readonly [number, number]> {
    return [await record(h, kinds[0]), await record(h, kinds[1])]
  }

  /** The phone has reported from this record: the one piece of evidence of which record the app holds. */
  function reported(h: Harness, deviceId: number): void {
    const device = h.devices.get(deviceId)
    if (device !== undefined) device.lastReportAt = T0
  }

  it('keeps the record that reported, moves the rest, and removes the duplicate through the normal path', async () => {
    const h = harness()
    const [low, high] = await twoRecords(h)
    const reporting = h.devices.get(low)
    if (reporting !== undefined) reporting.lastReportAt = T0
    const out = await h.service.register({ ...registration('inst-a'), caller: alice })
    expect(out.deviceId).toBe(low)
    expect(h.removed).toEqual([high])
    expect(h.merge.calls).toEqual([
      'repoint:dry',
      'movePush',
      'repoint:real',
      'repoint:dry',
      'finishPushMove',
    ])
  })

  it('merges nothing while no record has ever reported: the choice would be a guess that can strand the app', async () => {
    const h = harness()
    const [low, high] = await twoRecords(h)
    const out = await h.service.register({ ...registration('inst-a'), caller: alice })
    expect(out.deviceId).toBe(low)
    expect(h.removed).toEqual([])
    expect(h.merge.calls).toEqual([])
    expect(h.devices.has(high)).toBe(true)
    expect(h.log.warn).toHaveBeenCalledWith(
      expect.stringContaining('no record has reported'),
      expect.objectContaining({ tags: { deviceId: high } }),
    )
  })

  it('keeps the record the phone reported from last, whatever its id', async () => {
    const h = harness()
    const [low, high] = await twoRecords(h)
    const reporting = h.devices.get(high)
    if (reporting !== undefined) reporting.lastReportAt = T0
    const out = await h.service.register({ ...registration('inst-a'), caller: alice })
    expect(out.deviceId).toBe(high)
    expect(h.removed).toEqual([low])
  })

  it('moves the references BEFORE the removal and never removes while a reference is left', async () => {
    const h = harness()
    const [low] = await twoRecords(h)
    reported(h, low)
    h.merge.repointAnswer = (input) => ({
      ...settledReport(input),
      references: [
        {
          kind: 'notification-rule',
          owner: 'core-notifier',
          refId: 'g',
          label: 'group',
          outcome: 'would-repoint',
          detail: 'x',
        },
      ],
    })
    const out = await h.service.register({ ...registration('inst-a'), caller: alice })
    // The second dry run still saw a reference: the duplicate stays, and the registration succeeds.
    expect(h.removed).toEqual([])
    expect(out.deviceId).toBeGreaterThan(0)
    expect(h.merge.calls).not.toContain('finishPushMove')
  })

  it('a refusal changes nothing: no push move, no removal, and the reason is logged', async () => {
    const h = harness()
    const [low, high] = await twoRecords(h)
    reported(h, low)
    h.merge.repointAnswer = (input) => ({
      ...settledReport(input),
      references: [
        {
          kind: 'notification-rule',
          owner: 'core-notifier',
          refId: 'g',
          label: 'group',
          outcome: 'cannot-repoint',
          detail: 'order',
        },
      ],
    })
    await h.service.register({ ...registration('inst-a'), caller: alice })
    expect(h.merge.calls).toEqual(['repoint:dry'])
    expect(h.removed).toEqual([])
    expect(h.log.warn).toHaveBeenCalledWith(
      expect.stringContaining('merge refused'),
      expect.objectContaining({ tags: { deviceId: high } }),
    )
  })

  it('a required owner that did not answer is a refusal, never "nothing to move"', async () => {
    const h = harness()
    const [low] = await twoRecords(h)
    reported(h, low)
    h.merge.repointAnswer = (input) => ({
      ...settledReport(input),
      providers: settledReport(input).providers.filter((p) => p.addonId !== 'core-notifier'),
    })
    await h.service.register({ ...registration('inst-a'), caller: alice })
    expect(h.merge.calls).toEqual(['repoint:dry'])
    expect(h.removed).toEqual([])
  })

  it('a failing re-point never fails the registration and removes nothing', async () => {
    const h = harness()
    const [low] = await twoRecords(h)
    h.merge.failRepoint = true
    const out = await h.service.register({ ...registration('inst-a'), caller: alice })
    expect(out.deviceId).toBe(low)
    expect(h.removed).toEqual([])
  })

  it('never merges when an owner cannot be read', async () => {
    const h = harness()
    await twoRecords(h)
    const unreadable: PersonalDevicePorts = {
      ...h.ports,
      ownerState: async () => ({ kind: 'unknown' }),
    }
    await expect(
      new PersonalDeviceService(unreadable).register({ ...registration('inst-a'), caller: alice }),
    ).rejects.toThrow('retry')
    expect(h.merge.calls).toEqual([])
    expect(h.removed).toEqual([])
  })

  it('never merges two users on one phone', async () => {
    const h = harness()
    await record(h, 'phone')
    const other = await h.ports.createDevice(registration('inst-a'), 'bob')
    await h.ports.setOwner(other.deviceId, 'bob')
    await h.service.register({ ...registration('inst-a'), caller: alice })
    expect(h.removed).toEqual([])
    expect(h.merge.calls).toEqual([])
  })

  it('never folds a watch record into a phone', async () => {
    const h = harness()
    await twoRecords(h, ['phone', 'watch'])
    await h.service.register({ ...registration('inst-a'), caller: alice })
    expect(h.removed).toEqual([])
    expect(h.merge.calls).toEqual([])
  })

  it('leaves a record with no owner to the sweep', async () => {
    const h = harness()
    const [, high] = await twoRecords(h)
    h.owners.delete(high)
    await h.service.register({ ...registration('inst-a'), caller: alice })
    expect(h.removed).toEqual([])
    expect(h.merge.calls).toEqual([])
  })
})

describe('sweepUnowned', () => {
  it('removes a device that stays unowned across both reads, and keeps an owned one', async () => {
    const h = harness()
    const owned = await h.service.register({ ...registration('inst-a'), caller: alice })
    const orphan = await h.ports.createDevice(registration('inst-b'), 'bob')
    expect(await h.service.sweepUnowned()).toBe(1)
    expect(h.removed).toEqual([orphan.deviceId])
    expect(h.devices.has(owned.deviceId)).toBe(true)
    expect(h.log.warn).toHaveBeenCalledWith(
      expect.stringContaining('no owner'),
      expect.objectContaining({ tags: { deviceId: orphan.deviceId } }),
    )
  })

  it('keeps a device whose row device-manager does not answer for (unknown is not unowned)', async () => {
    const h = harness()
    await h.ports.createDevice(registration('inst-b'), 'bob')
    const missing: PersonalDevicePorts = {
      ...h.ports,
      ownerState: async () => ({ kind: 'unknown' }),
    }
    expect(await new PersonalDeviceService(missing).sweepUnowned()).toBe(0)
    expect(h.removed).toEqual([])
  })

  it('keeps a device that got its owner between the two reads', async () => {
    const h = harness()
    const orphan = await h.ports.createDevice(registration('inst-b'), 'bob')
    const adopted: PersonalDevicePorts = {
      ...h.ports,
      delay: async () => {
        h.owners.set(orphan.deviceId, 'bob')
      },
    }
    expect(await new PersonalDeviceService(adopted).sweepUnowned()).toBe(0)
    expect(h.removed).toEqual([])
  })

  it('removes nothing when the owner cannot be read', async () => {
    const h = harness()
    await h.ports.createDevice(registration('inst-b'), 'bob')
    const blind: PersonalDevicePorts = {
      ...h.ports,
      ownerState: async () => {
        throw new Error('device-manager unavailable')
      },
    }
    expect(await new PersonalDeviceService(blind).sweepUnowned()).toBe(0)
    expect(h.removed).toEqual([])
  })
})

describe('listMine', () => {
  it('lists only the caller own devices', async () => {
    const h = harness()
    const mine = await h.service.register({ ...registration('inst-a'), caller: alice })
    await h.service.register({ ...registration('inst-b', 'Bob phone'), caller: bob })
    const list = await h.service.listMine({ caller: alice })
    expect(list.map((d) => d.deviceId)).toEqual([mine.deviceId])
    expect(list[0]?.installationId).toBe('inst-a')
  })

  it('does not ask the owner of other users devices', async () => {
    const h = harness()
    await h.service.register({ ...registration('inst-a'), caller: alice })
    await h.service.register({ ...registration('inst-b', 'Bob phone'), caller: bob })
    const ownerOf = vi.fn(h.ports.ownerOf)
    const counting = new PersonalDeviceService({ ...h.ports, ownerOf })
    await counting.listMine({ caller: alice })
    expect(ownerOf).toHaveBeenCalledTimes(1)
  })
})

describe('adopt', () => {
  it('re-points the caller own record at the new installation', async () => {
    const h = harness()
    const { deviceId } = await h.service.register({ ...registration('old'), caller: alice })
    await h.service.adopt({ deviceId, installationId: 'new', caller: alice })
    expect(h.devices.get(deviceId)?.installationId).toBe('new')
  })

  it('refuses a device that is not the caller own', async () => {
    const h = harness()
    const { deviceId } = await h.service.register({ ...registration('old'), caller: alice })
    await expect(
      h.service.adopt({ deviceId, installationId: 'new', caller: bob }),
    ).rejects.toMatchObject({ i18nCode: 'personal-device.not-owner' })
  })

  it('refuses an installation that already reports as another device that has reported', async () => {
    const h = harness()
    const old = await h.service.register({ ...registration('old'), caller: alice })
    const fresh = await h.service.register({ ...registration('new'), caller: alice })
    await h.service.report({ ...report(fresh.deviceId, 'new'), caller: alice })
    await expect(
      h.service.adopt({ deviceId: old.deviceId, installationId: 'new', caller: alice }),
    ).rejects.toMatchObject({ i18nCode: 'personal-device.installation-in-use' })
  })

  it('replaces a placeholder the new installation registered but never reported from', async () => {
    const h = harness()
    const old = await h.service.register({ ...registration('old'), caller: alice })
    const fresh = await h.service.register({ ...registration('new'), caller: alice })
    await h.service.adopt({ deviceId: old.deviceId, installationId: 'new', caller: alice })
    expect(h.removed).toEqual([fresh.deviceId])
    expect(h.devices.get(old.deviceId)?.installationId).toBe('new')
  })

  it('keeps the placeholder when the rebind fails', async () => {
    const h = harness()
    const old = await h.service.register({ ...registration('old'), caller: alice })
    await h.service.register({ ...registration('new'), caller: alice })
    const device = h.devices.get(old.deviceId)
    if (device === undefined) throw new Error('device not created')
    device.failRebind = true
    await expect(
      h.service.adopt({ deviceId: old.deviceId, installationId: 'new', caller: alice }),
    ).rejects.toThrow('rebind failed')
    expect(h.removed).toEqual([])
  })
})

describe('report', () => {
  it('applies a report from the owner on the right installation', async () => {
    const h = harness()
    const { deviceId } = await h.service.register({ ...registration('inst-a'), caller: alice })
    const result = await h.service.report({ ...report(deviceId, 'inst-a'), caller: alice })
    expect(result).toEqual({ accepted: true })
    expect(h.devices.get(deviceId)?.applied).toHaveLength(1)
  })

  it('refuses a user who does not own the device, with a typed error and no write', async () => {
    const h = harness()
    const { deviceId } = await h.service.register({ ...registration('inst-a'), caller: alice })
    await expect(
      h.service.report({ ...report(deviceId, 'inst-a'), caller: bob }),
    ).rejects.toMatchObject({ i18nCode: 'personal-device.not-owner' })
    expect(h.devices.get(deviceId)?.applied).toHaveLength(0)
  })

  it('refuses an admin too: only the owner reports for a device', async () => {
    const h = harness()
    const { deviceId } = await h.service.register({ ...registration('inst-a'), caller: alice })
    await expect(
      h.service.report({ ...report(deviceId, 'inst-a'), caller: root }),
    ).rejects.toMatchObject({ i18nCode: 'personal-device.not-owner' })
  })

  it('refuses the owner on another installation, with a typed error and no write', async () => {
    const h = harness()
    const { deviceId } = await h.service.register({ ...registration('inst-a'), caller: alice })
    await expect(
      h.service.report({ ...report(deviceId, 'someone-elses-install'), caller: alice }),
    ).rejects.toMatchObject({ i18nCode: 'personal-device.installation-mismatch' })
    expect(h.devices.get(deviceId)?.applied).toHaveLength(0)
  })

  it('answers not-found for a device that does not exist', async () => {
    const h = harness()
    await expect(
      h.service.report({ ...report(999, 'inst-a'), caller: alice }),
    ).rejects.toMatchObject({ i18nCode: 'personal-device.not-found' })
  })

  it('drops a report that comes within the minimum spacing, and logs it with the device id', async () => {
    const h = harness()
    const { deviceId } = await h.service.register({ ...registration('inst-a'), caller: alice })
    await h.service.report({ ...report(deviceId, 'inst-a'), caller: alice })
    h.clock.now += PERSONAL_DEVICE_MIN_REPORT_SPACING_MS - 1
    const dropped = await h.service.report({ ...report(deviceId, 'inst-a'), caller: alice })
    expect(dropped).toEqual({ accepted: false, reason: 'too-soon' })
    expect(h.devices.get(deviceId)?.applied).toHaveLength(1)
    expect(h.log.warn).toHaveBeenCalledWith(
      expect.stringContaining('too soon'),
      expect.objectContaining({ tags: { deviceId } }),
    )
    h.clock.now += 1
    const accepted = await h.service.report({ ...report(deviceId, 'inst-a'), caller: alice })
    expect(accepted.accepted).toBe(true)
  })

  it('applies the spacing to a batch too: a trail is one report, not a way around the rule', async () => {
    const h = harness()
    const { deviceId } = await h.service.register({ ...registration('inst-a'), caller: alice })
    const trail = [
      { latitude: 1, longitude: 1, fixAt: T0 - 2 },
      { latitude: 2, longitude: 2, fixAt: T0 - 1 },
    ]
    await h.service.report({ ...report(deviceId, 'inst-a', { locations: trail }), caller: alice })
    h.clock.now += PERSONAL_DEVICE_MIN_REPORT_SPACING_MS - 1
    const dropped = await h.service.report({
      ...report(deviceId, 'inst-a', { locations: trail }),
      caller: alice,
    })
    expect(dropped).toEqual({ accepted: false, reason: 'too-soon' })
    expect(h.devices.get(deviceId)?.applied).toHaveLength(1)
  })

  it('lets only one of two concurrent reports of a device through', async () => {
    const h = harness()
    const { deviceId } = await h.service.register({ ...registration('inst-a'), caller: alice })
    const [first, second] = await Promise.all([
      h.service.report({ ...report(deviceId, 'inst-a'), caller: alice }),
      h.service.report({ ...report(deviceId, 'inst-a'), caller: alice }),
    ])
    expect([first.accepted, second.accepted].sort()).toEqual([false, true])
    expect(h.devices.get(deviceId)?.applied).toHaveLength(1)
  })

  it('logs ONE line per report for the fixes the device ignored, with the counts', async () => {
    const h = harness()
    const { deviceId } = await h.service.register({ ...registration('inst-a'), caller: alice })
    const device = h.devices.get(deviceId)
    if (device === undefined) throw new Error('device not created')
    device.ignoreLocation = true
    await h.service.report({ ...report(deviceId, 'inst-a'), caller: alice })
    const lines = h.log.warn.mock.calls.filter(([message]) => String(message).includes('ignored'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toEqual([
      expect.any(String),
      expect.objectContaining({
        tags: { deviceId },
        meta: expect.objectContaining({ stale: 2, future: 1, applied: 4 }),
      }),
    ])
  })
})

describe('report: a trail the history cannot take now (planning#1317)', () => {
  async function registered() {
    const h = harness()
    const { deviceId } = await h.service.register({ ...registration('inst-a'), caller: alice })
    const device = h.devices.get(deviceId)
    if (device === undefined) throw new Error('device not created')
    return { h, deviceId, device }
  }

  it('asks for the stays only when the history took the trail', async () => {
    const { h, deviceId, device } = await registered()
    const input = { ...report(deviceId, 'inst-a'), caller: alice }
    for (const trail of ['none', 'refused', 'not-recorded'] as const) {
      device.trail = trail
      h.clock.now += 60_000
      await h.service.report(input)
    }
    expect(h.ports.trailRecorded).not.toHaveBeenCalled()
    device.trail = 'recorded'
    h.clock.now += 60_000
    await h.service.report(input)
    expect(h.ports.trailRecorded).toHaveBeenCalledExactlyOnceWith(deviceId)
  })

  it('answers trail-not-recorded, and a retry after the spacing goes through', async () => {
    const { h, deviceId, device } = await registered()
    device.trail = 'not-recorded'
    const input = { ...report(deviceId, 'inst-a'), caller: alice }
    expect(await h.service.report(input)).toEqual({
      accepted: false,
      reason: 'trail-not-recorded',
    })
    device.trail = 'recorded'
    h.clock.now += PERSONAL_DEVICE_MIN_REPORT_SPACING_MS
    expect(await h.service.report(input)).toEqual({ accepted: true })
  })

  it.each(['none', 'refused'] as const)('accepts a report whose trail is %s', async (trail) => {
    const { h, deviceId, device } = await registered()
    device.trail = trail
    expect(await h.service.report({ ...report(deviceId, 'inst-a'), caller: alice })).toEqual({
      accepted: true,
    })
  })

  it('logs one info line when the background position access changes, none when it does not', async () => {
    const { h, deviceId } = await registered()
    const send = async (background: boolean) => {
      h.clock.now += PERSONAL_DEVICE_MIN_REPORT_SPACING_MS
      await h.service.report({
        ...report(deviceId, 'inst-a', {
          positionAccess: { background, permission: background ? 'always' : 'when-in-use' },
        }),
        caller: alice,
      })
    }
    await send(true)
    await send(true)
    await send(false)
    h.clock.now += PERSONAL_DEVICE_MIN_REPORT_SPACING_MS
    await h.service.report({ ...report(deviceId, 'inst-a'), caller: alice })
    const lines = h.log.info.mock.calls.filter(([m]) => String(m).includes('position access'))
    expect(lines.map(([, extra]) => extra)).toEqual([
      {
        tags: { deviceId },
        meta: { from: null, to: { background: true, permission: 'always' } },
      },
      {
        tags: { deviceId },
        meta: {
          from: { background: true, permission: 'always' },
          to: { background: false, permission: 'when-in-use' },
        },
      },
    ])
  })
})

describe('unregister', () => {
  it('lets the owner remove the device through device-manager', async () => {
    const h = harness()
    const { deviceId } = await h.service.register({ ...registration('inst-a'), caller: alice })
    await expect(h.service.unregister({ deviceId, caller: alice })).resolves.toEqual({
      removed: true,
    })
    expect(h.removed).toEqual([deviceId])
  })

  it('lets an admin remove anyone device', async () => {
    const h = harness()
    const { deviceId } = await h.service.register({ ...registration('inst-a'), caller: alice })
    await h.service.unregister({ deviceId, caller: root })
    expect(h.removed).toEqual([deviceId])
  })

  it('refuses another user and removes nothing', async () => {
    const h = harness()
    const { deviceId } = await h.service.register({ ...registration('inst-a'), caller: alice })
    await expect(h.service.unregister({ deviceId, caller: bob })).rejects.toMatchObject({
      i18nCode: 'personal-device.not-owner',
    })
    expect(h.removed).toEqual([])
  })

  it('answers removed:false for a device that is already gone', async () => {
    const h = harness()
    await expect(h.service.unregister({ deviceId: 5, caller: alice })).resolves.toEqual({
      removed: false,
    })
  })
})
