/**
 * The spoken-name clash warning as `SkillRuntime` wires it (planning#1136): expose and rename
 * warn when another exposed device is spoken by the same name; a check that fails still lets the
 * expose complete and push; nothing is ever refused.
 *
 * Disarm: dropping the `spoken-name-clash` import, or the try/catch in `warnOnSpokenNameClash`,
 * fails these cases.
 */
import { describe, expect, it, vi } from 'vitest'
import { SkillRuntime, type SkillRuntimeHost } from '../skill-runtime.js'

interface Harness {
  readonly runtime: SkillRuntime
  readonly warn: ReturnType<typeof vi.fn>
  readonly pushDevice: ReturnType<typeof vi.fn>
  readonly failDevice: { id: number | null }
}

function harness(): Harness {
  const warn = vi.fn()
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn,
    error: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  const names = new Map<number, string>([
    [1, 'Luce Salotto'],
    [2, 'luce  salotto'],
    [3, 'Ventilatore'],
  ])
  const failDevice: { id: number | null } = { id: null }
  const prefs = new Map<number, Record<string, unknown>>()
  const ctx = {
    logger,
    settings: {
      readDeviceStore: async (id: number) => prefs.get(id) ?? {},
    },
    api: {
      deviceManager: {
        getDevice: {
          query: async ({ deviceId }: { deviceId: number }) => {
            if (failDevice.id === deviceId) throw new Error('registry down')
            return { id: deviceId, name: names.get(deviceId) ?? 'x', type: 'light' }
          },
        },
      },
    },
  }
  const host = {
    ctx,
    handles: { exports: { put: vi.fn().mockResolvedValue(undefined) } },
  }
  const runtime = new SkillRuntime('inst', Object.assign(host) as SkillRuntimeHost)
  const pushDevice = vi.fn().mockResolvedValue({})
  runtime['syncEngine'] = Object.assign({ pushDevice })
  runtime['visionRef'] = Object.assign({
    readPrefs: async (id: number) => prefs.get(id) ?? {},
    writePrefs: async (id: number, patch: Record<string, unknown>) => {
      prefs.set(id, { ...prefs.get(id), ...patch })
    },
  })
  runtime['visibilityRef'] = Object.assign({ refresh: async () => {} })
  runtime['endpointCacheRef'] = Object.assign({ invalidateDevices: () => {} })
  return { runtime, warn, pushDevice, failDevice }
}

const clashWarnings = (warn: ReturnType<typeof vi.fn>) =>
  warn.mock.calls.filter((c) => String(c[0]).includes('same spoken name'))

describe('spoken-name clash wiring', () => {
  it('warns on expose when another exposed device has the same spoken name', async () => {
    const h = harness()
    await h.runtime.exposeDevice('1')
    expect(clashWarnings(h.warn)).toHaveLength(0)
    await h.runtime.exposeDevice('2')
    const calls = clashWarnings(h.warn)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.[1]).toMatchObject({ tags: { deviceId: 2 }, meta: { clashingDeviceIds: [1] } })
    expect(h.pushDevice).toHaveBeenCalledTimes(2)
  })

  it('still completes the expose and the push when the check fails', async () => {
    const h = harness()
    await h.runtime.exposeDevice('1')
    h.failDevice.id = 1
    await expect(h.runtime.exposeDevice('3')).resolves.toBeUndefined()
    expect(h.runtime.findEntry(3)).not.toBeNull()
    expect(h.pushDevice).toHaveBeenCalledWith(3)
    const failed = h.warn.mock.calls.filter((c) => String(c[0]).includes('clash check failed'))
    expect(failed[0]?.[1]).toMatchObject({ tags: { deviceId: 3 } })
  })

  it('warns when a rename of an exposed device creates a clash', async () => {
    const h = harness()
    await h.runtime.exposeDevice('1')
    await h.runtime.exposeDevice('3')
    expect(clashWarnings(h.warn)).toHaveLength(0)
    await h.runtime.setExposedName('3', 'LUCE SALOTTO')
    const calls = clashWarnings(h.warn)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.[1]).toMatchObject({ tags: { deviceId: 3 } })
  })
})
