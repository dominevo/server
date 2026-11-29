/**
 * A dispatcher refusal names the argument bag it could not route, in a log line and in the error
 * the caller reads. A field the method's schema declares secret (D783) must be masked in both,
 * whatever its key is called.
 */
import type { CapabilityRegistry } from '@dominevo/server/system'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { requireDeviceCollection } from '../device-collection-dispatch.js'

const SECRET = 'CAFE-0123-4567-89AB-INSTALL'
const DEVICE_ID = 11

const definition = {
  name: 'secret-cap',
  mode: 'collection',
  methods: {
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

function registry(): CapabilityRegistry {
  const provider = { listSources: () => [{ source: 'only-this' }], redeem: () => ({ ok: true }) }
  return {
    getDefinition: () => definition,
    getCollectionEntries: () => [['addon-a', provider]],
    getNativeProvider: () => null,
    getNativeAddonId: () => null,
    resolveCollectionForDevice: () => [provider],
    getSingleton: (cap: string) =>
      cap === 'device-manager'
        ? {
            getBindings: async () => ({
              entries: [{ capName: 'secret-cap', providerAddonId: 'addon-a' }],
            }),
          }
        : null,
  } as never
}

describe('a refusal never echoes a field the schema declares secret', () => {
  it('masks it in the log meta and in the error message', async () => {
    const warn = vi.fn()
    const dispatcher = requireDeviceCollection(registry(), 'secret-cap', {
      warn,
      info: vi.fn(),
    } as never)
    const failure = await (dispatcher as unknown as { redeem: (i: unknown) => Promise<unknown> })
      .redeem({
        deviceId: DEVICE_ID,
        source: 'nobody-claims-this',
        credential: { kind: 'install-code', value: SECRET },
      })
      .then(
        () => null,
        (err: unknown) => err,
      )
    expect(String(failure)).toMatch(/no source of device/)
    expect(String(failure)).not.toContain(SECRET)
    expect(JSON.stringify(warn.mock.calls)).not.toContain(SECRET)
    expect(JSON.stringify(warn.mock.calls)).toContain('install-code')
  })
})
