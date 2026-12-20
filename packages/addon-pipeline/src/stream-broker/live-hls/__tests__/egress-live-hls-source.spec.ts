import { Fmp4FragmentPlane } from '@dominevo/types/node'
import { describe, expect, it } from 'vitest'
import type { EgressCopyPreview } from '../../stream-broker/egress-transcode-manager.js'
import {
  createEgressLiveHlsSource,
  type LiveHlsEgressPort,
  LiveHlsTranscodeRequiredError,
} from '../egress-live-hls-source.js'
import { FakeLogger } from './fake-logger.js'

const COPYABLE: EgressCopyPreview = {
  copy: true,
  unsatisfied: [],
  factsKnown: true,
}
const UNPROVEN: EgressCopyPreview = {
  copy: false,
  unsatisfied: [{ constraint: 'codec', reason: 'the source stream declares no codec' }],
  factsKnown: false,
}
const PROVEN_NOT_COPYABLE: EgressCopyPreview = {
  copy: false,
  unsatisfied: [{ constraint: 'width', reason: 'source 3840 > requested 1280' }],
  factsKnown: true,
}

function egress(
  transcoded: boolean,
  preview: EgressCopyPreview = COPYABLE,
): LiveHlsEgressPort & {
  readonly requests: Parameters<LiveHlsEgressPort['acquireFragments']>[0][]
  readonly released: string[]
} {
  const requests: Parameters<LiveHlsEgressPort['acquireFragments']>[0][] = []
  const released: string[] = []
  return {
    requests,
    released,
    previewCopy: () => preview,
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
      logger: new FakeLogger(),
      egress: port,
      partTargetMs: 250,
    }).open(101, 'low', 'play')

    expect(port.requests).toHaveLength(1)
    const request = port.requests[0]!
    expect(request.cut).toBe('part')
    expect(request.fragmentMs).toBe(250)
    expect(request.encode.source).toEqual({ kind: 'profile', profile: 'low' })
    expect(request.encode.encode).toEqual({
      video: { codec: 'source' },
      audio: { codec: 'aac' },
    })

    await source.stop()
    expect(port.released).toEqual(['egress:k1'])
  })

  it('REFUSES a source whose facts prove it cannot be copied BEFORE any child is spawned', async () => {
    const port = egress(true, PROVEN_NOT_COPYABLE)
    const log = new FakeLogger()
    await expect(
      createEgressLiveHlsSource({
        logger: log,
        egress: port,
        partTargetMs: 250,
      }).open(101, 'low', 'play'),
    ).rejects.toBeInstanceOf(LiveHlsTranscodeRequiredError)
    expect(port.requests).toEqual([])
    expect(port.released).toEqual([])
    expect(log.warn).toHaveBeenCalledWith(
      'live hls: the source cannot be copied — refused before any encode',
      expect.objectContaining({ tags: { deviceId: 101 } }),
    )
  })

  it('where the facts are unknown it tries, logs that, and still refuses an encode afterwards', async () => {
    const port = egress(true, UNPROVEN)
    const log = new FakeLogger()
    await expect(
      createEgressLiveHlsSource({
        logger: log,
        egress: port,
        partTargetMs: 250,
      }).open(101, 'low', 'play'),
    ).rejects.toBeInstanceOf(LiveHlsTranscodeRequiredError)
    expect(port.requests).toHaveLength(1)
    expect(port.released).toEqual(['egress:k1'])
    expect(log.info).toHaveBeenCalledWith(
      'live hls: the source facts are unknown — trying, will refuse if it encodes',
      expect.objectContaining({ tags: { deviceId: 101 } }),
    )
  })
})
