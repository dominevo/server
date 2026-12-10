/**
 * `brightness.stepBrightness` and `fan-control.toggleOscillating` are kernel
 * defaults (D1149): they read the owner's own slice, compute the absolute
 * value and call the provider's absolute setter. An unknown slice refuses and
 * logs the device (D393) — it never guesses.
 */
import { describe, expect, it, vi } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import {
  RelativeActionRefusedError,
  withDefaultRelativeActions,
  type RelativeActionRead,
} from '../relative-actions.js'

const DEVICE_ID = 77

function read(slice: unknown, warn: IScopedLogger['warn'] = () => {}): RelativeActionRead {
  return { deviceId: DEVICE_ID, readSlice: () => slice, logger: { warn, info: () => {} } }
}

function method(provider: object, name: string): (input: object) => Promise<void> {
  const fn: unknown = Reflect.get(provider, name)
  if (typeof fn !== 'function') throw new Error(`provider has no ${name}`)
  return (input) => fn.call(provider, input)
}

describe('brightness.stepBrightness', () => {
  it('writes the absolute level, clamped to 0 and 100', async () => {
    const cases: ReadonlyArray<readonly [number, number, number]> = [
      [50, 10, 60],
      [50, -20, 30],
      [95, 10, 100],
      [5, -10, 0],
    ]
    for (const [level, delta, expected] of cases) {
      const setBrightness = vi.fn(async () => {})
      const p = withDefaultRelativeActions(
        'brightness',
        { setBrightness },
        read({ level, lastChangedAt: 1 }),
      )
      await method(p, 'stepBrightness')({ deviceId: DEVICE_ID, delta })
      expect(setBrightness).toHaveBeenCalledWith({ deviceId: DEVICE_ID, level: expected })
    }
  })

  it('refuses an unknown level, logs the device, and writes nothing', async () => {
    for (const [slice, reason] of [
      [undefined, 'no-slice'],
      [{ level: null }, 'stale'],
      [{ level: 'x' }, 'stale'],
      [{ level: Number.NaN }, 'stale'],
    ] as const) {
      const setBrightness = vi.fn(async () => {})
      const warn = vi.fn<IScopedLogger['warn']>()
      const p = withDefaultRelativeActions('brightness', { setBrightness }, read(slice, warn))
      const err = await method(
        p,
        'stepBrightness',
      )({ deviceId: DEVICE_ID, delta: 10 }).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(RelativeActionRefusedError)
      expect(err).toMatchObject({ reason, deviceId: DEVICE_ID })
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('stepBrightness refused'),
        expect.objectContaining({ tags: { deviceId: DEVICE_ID } }),
      )
      expect(setBrightness).not.toHaveBeenCalled()
    }
  })

  it('keeps a step the provider wrote, and leaves other caps alone', () => {
    const own = vi.fn(async () => {})
    const p = withDefaultRelativeActions(
      'brightness',
      { setBrightness: vi.fn(async () => {}), stepBrightness: own },
      read({ level: 10 }),
    )
    expect(Reflect.get(p, 'stepBrightness')).toBe(own)
    const other = { setBrightness: vi.fn(async () => {}) }
    expect(withDefaultRelativeActions('color', other, read({ level: 10 }))).toBe(other)
  })
})

describe('fan-control.toggleOscillating', () => {
  it('writes the opposite of the known state', async () => {
    for (const [oscillating, expected] of [
      [true, false],
      [false, true],
    ] as const) {
      const setOscillating = vi.fn(async () => {})
      const p = withDefaultRelativeActions('fan-control', { setOscillating }, read({ oscillating }))
      await method(p, 'toggleOscillating')({ deviceId: DEVICE_ID })
      expect(setOscillating).toHaveBeenCalledWith({
        deviceId: DEVICE_ID,
        oscillating: expected,
      })
    }
  })

  it('refuses a null (never reported) or missing state and logs the device', async () => {
    for (const [slice, reason] of [
      [undefined, 'no-slice'],
      [{ oscillating: null }, 'stale'],
    ] as const) {
      const setOscillating = vi.fn(async () => {})
      const warn = vi.fn<IScopedLogger['warn']>()
      const p = withDefaultRelativeActions('fan-control', { setOscillating }, read(slice, warn))
      const err = await method(
        p,
        'toggleOscillating',
      )({ deviceId: DEVICE_ID }).catch((e: unknown) => e)
      expect(err).toMatchObject({ reason, deviceId: DEVICE_ID })
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('toggleOscillating refused'),
        expect.objectContaining({ tags: { deviceId: DEVICE_ID } }),
      )
      expect(setOscillating).not.toHaveBeenCalled()
    }
  })

  it('adds nothing, and says so for the device, when the provider has no absolute setter', () => {
    const p = { getStatus: vi.fn() }
    const warn = vi.fn<IScopedLogger['warn']>()
    const info = vi.fn<IScopedLogger['info']>()
    const r: RelativeActionRead = {
      deviceId: 4242,
      readSlice: () => ({ oscillating: true }),
      logger: { warn, info },
    }
    expect(withDefaultRelativeActions('fan-control', p, r)).toBe(p)
    expect(info).toHaveBeenCalledTimes(1)
    expect(info).toHaveBeenCalledWith(
      expect.stringContaining('toggleOscillating is not offered'),
      expect.objectContaining({ tags: { deviceId: 4242 } }),
    )
  })
})
