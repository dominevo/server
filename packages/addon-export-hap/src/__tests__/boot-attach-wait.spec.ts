import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BOOT_ATTACH_GRACE_MS,
  BootAttachWait,
  type BootAttachWaitMeta,
} from '../boot-attach-wait.js'

interface Said {
  readonly level: 'warn' | 'info'
  readonly deviceId: number
  readonly message: string
  readonly meta: BootAttachWaitMeta
}

function rig(wanted: (instanceId: string, deviceId: number) => boolean = () => true) {
  const said: Said[] = []
  const wait = new BootAttachWait({
    wanted,
    warn: (deviceId, message, meta) => said.push({ level: 'warn', deviceId, message, meta }),
    info: (deviceId, message, meta) => said.push({ level: 'info', deviceId, message, meta }),
  })
  return { said, wait }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('BootAttachWait', () => {
  it('a device attached inside the grace period is never a warning, and nothing more is said', () => {
    const { said, wait } = rig()
    wait.defer('bridge', 7, 'bound: device-transitions')
    vi.advanceTimersByTime(5_000)
    wait.attached('bridge', 7)
    vi.advanceTimersByTime(BOOT_ATTACH_GRACE_MS * 3)
    expect(said).toEqual([])
  })

  it('a device still not attached when the grace period ends is warned about once, with its reason', () => {
    const { said, wait } = rig()
    wait.defer('bridge', 7, 'bound: device-transitions')
    vi.advanceTimersByTime(BOOT_ATTACH_GRACE_MS - 1)
    expect(said).toEqual([])
    vi.advanceTimersByTime(1)
    vi.advanceTimersByTime(BOOT_ATTACH_GRACE_MS * 10)
    expect(said).toHaveLength(1)
    expect(said[0]).toMatchObject({
      level: 'warn',
      deviceId: 7,
      meta: {
        instanceId: 'bridge',
        reason: 'bound: device-transitions',
        waitedMs: BOOT_ATTACH_GRACE_MS,
      },
    })
  })

  it('a device attached after its warning is said to be attached', () => {
    const { said, wait } = rig()
    wait.defer('bridge', 7, 'no media-player binding')
    vi.advanceTimersByTime(BOOT_ATTACH_GRACE_MS + 30_000)
    wait.attached('bridge', 7)
    wait.attached('bridge', 7)
    expect(said.map((s) => s.level)).toEqual(['warn', 'info'])
    expect(said[1]?.meta.waitedMs).toBe(BOOT_ATTACH_GRACE_MS + 30_000)
  })

  it('a device no longer exposed is not waited for', () => {
    const { said, wait } = rig(() => false)
    wait.defer('bridge', 7, 'bound: nothing')
    vi.advanceTimersByTime(BOOT_ATTACH_GRACE_MS * 2)
    expect(said).toEqual([])
  })

  it('each device has its own grace period', () => {
    const { said, wait } = rig()
    wait.defer('bridge', 1, 'a')
    vi.advanceTimersByTime(60_000)
    wait.defer('bridge', 2, 'b')
    vi.advanceTimersByTime(BOOT_ATTACH_GRACE_MS - 60_000)
    expect(said.map((s) => s.deviceId)).toEqual([1])
    vi.advanceTimersByTime(60_000)
    expect(said.map((s) => s.deviceId)).toEqual([1, 2])
  })

  it('dispose stops the wait', () => {
    const { said, wait } = rig()
    wait.defer('bridge', 7, 'a')
    wait.dispose()
    vi.advanceTimersByTime(BOOT_ATTACH_GRACE_MS * 2)
    expect(said).toEqual([])
  })

  it('says the latest reason, and counts the wait from the first', () => {
    const { said, wait } = rig()
    wait.defer('bridge', 7, 'no media-player binding')
    vi.advanceTimersByTime(60_000)
    wait.defer('bridge', 7, 'bound: device-transitions')
    vi.advanceTimersByTime(BOOT_ATTACH_GRACE_MS)
    expect(said).toHaveLength(1)
    expect(said[0]?.meta).toMatchObject({
      reason: 'bound: device-transitions',
      waitedMs: BOOT_ATTACH_GRACE_MS,
    })
  })

  it('a warned device that is no longer exposed is forgotten: a later attach is not called late', () => {
    let exposed = true
    const { said, wait } = rig(() => exposed)
    wait.defer('bridge', 7, 'bound: device-transitions')
    vi.advanceTimersByTime(BOOT_ATTACH_GRACE_MS)
    expect(said.map((l) => l.level)).toEqual(['warn'])

    exposed = false
    vi.advanceTimersByTime(BOOT_ATTACH_GRACE_MS)
    exposed = true
    wait.attached('bridge', 7)
    expect(said.map((l) => l.level)).toEqual(['warn'])
    // Nothing waits any more: no timer is left running.
    expect(vi.getTimerCount()).toBe(0)
  })
})
