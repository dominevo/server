import type { IScopedLogger } from '@dominevo/types'
import { Fmp4FragmentPlane } from '@dominevo/types/node'
import { describe, expect, it, vi } from 'vitest'

import {
  createEgressLiveHlsSource,
  LiveHlsTranscodeRequiredError,
  type LiveHlsEgressPort,
} from '../egress-live-hls-source.js'

function logger(): IScopedLogger {
  const log = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => log,
    withTags: () => log,
  }
  return log as unknown as IScopedLogger
}

function egress(transcoded: boolean): LiveHlsEgressPort & {
  readonly requests: Parameters<LiveHlsEgressPort['acquireFragments']>[0][]
  readonly released: string[]
} {
  const requests: Parameters<LiveHlsEgressPort['acquireFragments']>[0][] = []
  const released: string[] = []
  return {
    requests,
    released,
    acquireFragments: async (request) => {
      requests.push(request)
      return {
        pipelineKey: 'egress:k1',
        plane: new Fmp4FragmentPlane(),
        decodeHwAccel: null,
        fragmentLengthEnforced: transcoded,
      }
    },
    release: async ({ pipelineKey }) => {
      released.push(pipelineKey)
    },
  }
}

describe('createEgressLiveHlsSource', () => {
  it('asks for a part-cut copy: the source codec, AAC audio, the part cadence', async () => {
    const port = egress(false)
    const source = await createEgressLiveHlsSource({
      logger: logger(),
      egress: port,
      partTargetMs: 250,
    }).open(101, 'low')

    expect(port.requests).toHaveLength(1)
    const request = port.requests[0]!
    expect(request.cut).toBe('part')
    expect(request.fragmentMs).toBe(250)
    expect(request.encode.source).toEqual({ kind: 'profile', profile: 'low' })
    expect(request.encode.encode).toEqual({ video: { codec: 'source' }, audio: { codec: 'aac' } })

    await source.stop()
    expect(port.released).toEqual(['egress:k1'])
  })

  it('REFUSES a source the manager would encode, and gives the child back', async () => {
    const port = egress(true)
    await expect(
      createEgressLiveHlsSource({ logger: logger(), egress: port, partTargetMs: 250 }).open(
        101,
        'low',
      ),
    ).rejects.toBeInstanceOf(LiveHlsTranscodeRequiredError)
    expect(port.released).toEqual(['egress:k1'])
  })
})
