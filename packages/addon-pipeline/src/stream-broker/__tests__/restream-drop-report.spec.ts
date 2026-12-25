/**
 * The drop line says WHO lost video, how much, and whether the old rule would
 * have cut a picture in half (D1245). It keeps its 30 s window.
 */
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { RtspRestreamer } from '../rtsp/rtsp-restreamer.js'
import { MAX_WRITE_BUFFER } from '../rtsp/rtsp-types.js'
import {
  packetsOf,
  readBitstream,
  type ScriptedClient,
  scriptedClient,
  sdpFor,
} from './fixtures/slow-client.js'

const OVER = MAX_WRITE_BUFFER + 1

interface LogLine {
  readonly message: string
  readonly tags: unknown
  readonly meta: Record<string, unknown>
}

function recordingLogger(lines: LogLine[]): IScopedLogger {
  const take: IScopedLogger['info'] = (message, extra) => {
    lines.push({ message, tags: extra?.tags, meta: { ...extra?.meta } })
  }
  const logger: IScopedLogger = {
    debug: take,
    info: take,
    warn: take,
    error: take,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

describe('restream dropped packets, per client', () => {
  let lines: LogLine[]
  let restreamer: RtspRestreamer
  const source = packetsOf('h265', readBitstream('closed-gop-multi-slice.h265'))

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 })
    lines = []
    restreamer = new RtspRestreamer('17/high')
    restreamer.setLogger(recordingLogger(lines))
    restreamer.setCameraSdp(sdpFor('h265'), 'h265', null)
  })
  afterEach(() => vi.useRealTimers())

  const join = (userAgent: string): ScriptedClient => {
    const client = scriptedClient(sdpFor('h265'), userAgent)
    restreamer.addSession(client.session)
    return client
  }
  const push = (from: number, to: number): void => {
    for (const { packet, keyframe } of source.slice(from, to)) {
      restreamer.pushRtpPassthrough(packet.data, keyframe, false)
      vi.advanceTimersByTime(1)
    }
  }
  const dropLines = (): readonly LogLine[] =>
    lines.filter(({ message }) => message === 'restream dropped packets')

  it('names the client that is behind and not the one that keeps up, once per window', () => {
    const slow = join('recorder')
    join('viewer-app')
    // The first picture has more packets than this: the backlog begins inside it.
    push(0, 3)
    slow.setBacklog(OVER)
    push(3, 60)
    expect(dropLines()).toHaveLength(1)
    expect(dropLines()[0]).toMatchObject({
      tags: { deviceId: 17 },
      meta: {
        clients: [
          {
            consumer: 'recorder',
            purpose: 'recording',
            cuts: 1,
            picturesFinishedOverBacklog: 1,
            picturesCutInside: 0,
            resumedWithoutKeyframe: 0,
          },
        ],
      },
    })
    vi.advanceTimersByTime(30_000)
    // Into the next keyframe, whose held parameter sets are lost with it.
    push(60, 70)
    vi.advanceTimersByTime(30_000)
    push(70, 71)
    expect(dropLines()).toHaveLength(3)
    // Every packet is accounted for: sent to the slow client, or on a line.
    const reports = dropLines().flatMap(({ meta }) => meta['clients'])
    const dropped = reports.reduce(
      (sum: number, r) => sum + z.object({ droppedPackets: z.number() }).parse(r).droppedPackets,
      0,
    )
    // By sequence number: a client that joins inside a keyframe gets a packet twice.
    const sent = new Set(slow.received().map((rtp) => rtp.readUInt16BE(2)))
    expect(dropped + sent.size).toBe(71)
  })

  it('a client that left is still named on the next line', () => {
    const gone = join('recorder')
    const slow = join('viewer-app')
    push(0, 3)
    gone.setBacklog(OVER)
    push(3, 40)
    restreamer.removeSession(gone.session.getSessionId())
    vi.advanceTimersByTime(30_000)
    slow.setBacklog(OVER)
    push(40, 80)
    const last = dropLines().at(-1)?.meta['clients']
    expect(last).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ consumer: 'recorder' }),
        expect.objectContaining({ consumer: 'viewer-app' }),
      ]),
    )
  })
})
