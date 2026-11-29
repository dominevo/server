/**
 * A dispatcher refusal names the argument bag it could not route, in a log line and in the error
 * the caller reads. A field the method's schema declares secret (D783) must be masked in both,
 * whatever its key is called.
 *
 * The refusal branch needs two bound sources (a lone source is called directly) and an id that
 * neither of them claims, so the registry here is the real one with two registered providers.
 */
import { CapabilityRegistry } from '@dominevo/server/system'
import type { CapabilityDefinition, IScopedLogger } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { requireDeviceCollection } from '../device-collection-dispatch.js'

const SECRET = 'CAFE-0123-4567-89AB-INSTALL'
const DEVICE_ID = 11
const CAP = 'secret-cap'

const secretCap: CapabilityDefinition = {
  name: CAP,
  scope: 'device',
  mode: 'collection',
  methods: {
    listSources: {
      kind: 'query',
      input: z.object({ deviceId: z.number() }),
      output: z.array(z.object({ source: z.string() })),
    },
    redeem: {
      kind: 'mutation',
      input: z.object({
        deviceId: z.number(),
        source: z.string(),
        credential: z.object({ kind: z.string(), value: z.string().meta({ secret: true }) }),
      }),
      output: z.object({ ok: z.boolean() }),
    },
  },
}

const deviceManagerCap: CapabilityDefinition = {
  name: 'device-manager',
  scope: 'system',
  mode: 'singleton',
  methods: {},
}

function sourceProvider(source: string): {
  listSources: () => readonly { source: string }[]
  redeem: () => { ok: boolean }
} {
  return { listSources: () => [{ source }], redeem: () => ({ ok: true }) }
}

function logger(warn: IScopedLogger['warn']): IScopedLogger {
  return {
    error: vi.fn(),
    warn,
    info: vi.fn(),
    debug: vi.fn(),
    child: vi.fn().mockReturnThis(),
    withTags: vi.fn().mockReturnThis(),
  }
}

function registry(log: IScopedLogger): CapabilityRegistry {
  const reg = new CapabilityRegistry(log)
  reg.declareCapability(secretCap)
  reg.declareCapability(deviceManagerCap)
  reg.registerProvider(CAP, 'addon-a', sourceProvider('only-a'))
  reg.registerProvider(CAP, 'addon-b', sourceProvider('only-b'))
  reg.registerProvider('device-manager', 'device-manager-addon', {
    getBindings: async () => ({
      entries: [
        { capName: CAP, providerAddonId: 'addon-a' },
        { capName: CAP, providerAddonId: 'addon-b' },
      ],
    }),
  })
  return reg
}

describe('a refusal never echoes a field the schema declares secret', () => {
  it('masks it in the log meta and in the error message', async () => {
    const warn = vi.fn()
    const dispatcher = requireDeviceCollection(registry(logger(warn)), CAP, logger(warn))
    const redeem = dispatcher?.redeem
    expect(redeem).toBeDefined()
    const failure = await Promise.resolve(
      redeem?.({
        deviceId: DEVICE_ID,
        source: 'nobody-claims-this',
        credential: { kind: 'install-code', value: SECRET },
      }),
    ).then(
      () => null,
      (err: unknown) => err,
    )
    expect(String(failure)).toMatch(/no source of device/)
    expect(String(failure)).not.toContain(SECRET)
    const refusal = warn.mock.calls.filter(([message]) => String(message).includes('refused'))
    expect(refusal).toHaveLength(1)
    expect(JSON.stringify(refusal)).not.toContain(SECRET)
    expect(JSON.stringify(refusal)).toContain('install-code')
  })
})
