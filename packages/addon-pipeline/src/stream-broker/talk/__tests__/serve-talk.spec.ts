/**
 * Disarm: declare `deviceGate: 'live-media'` (or none) in `serve-talk.ts` → the plane row fails;
 * swallow the serve error → the failure row fails.
 */
import type { AddonDataPlaneHandle, AddonDataPlaneServeOptions } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'

import { serveTalk } from '../serve-talk.js'
import { TalkLeases } from '../talk-lease.js'
import { fakeIntercom, quietLogger } from './talk-fixtures.js'

describe('serveTalk', () => {
  it('serves a viewer plane gated on talk, reachable by a device credential', async () => {
    const serve = vi.fn<(input: AddonDataPlaneServeOptions) => Promise<AddonDataPlaneHandle>>(
      async (input) => ({
        baseUrl: 'http://127.0.0.1:1',
        prefix: input.prefix,
        dispose: async () => undefined,
      }),
    )
    const sessions = await serveTalk({
      logger: quietLogger(),
      dataPlane: { serve },
      addonId: 'stream-broker',
      intercom: fakeIntercom(),
      leases: new TalkLeases(),
    })
    expect(sessions).not.toBeNull()
    expect(serve.mock.calls[0]?.[0]).toMatchObject({
      prefix: 'talk',
      access: 'viewer',
      deviceExtension: true,
      deviceGate: 'talk',
    })
    await sessions?.dispose()
  })

  it('serves nothing, and says so, when the host has no data plane or serve fails', async () => {
    const log = quietLogger()
    const args = {
      logger: log,
      addonId: 'stream-broker',
      intercom: fakeIntercom(),
      leases: new TalkLeases(),
    }
    expect(await serveTalk({ ...args, dataPlane: undefined })).toBeNull()
    const failing = await serveTalk({
      ...args,
      dataPlane: {
        serve: async () => {
          throw new Error('boom')
        },
      },
    })
    expect(failing).toBeNull()
    expect(log.warn).toHaveBeenCalledTimes(2)
  })
})
