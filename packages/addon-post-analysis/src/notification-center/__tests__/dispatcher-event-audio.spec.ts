/**
 * The event's audio as a notification attachment (planning#1172): the audio goes after the
 * clip, an omission is logged with its reason and the device id, and a rule that did not ask
 * for audio never asks the render for it.
 */
import { describe, expect, it } from 'vitest'
import { makeLogRecorder } from '../../pipeline-analytics/__tests__/test-helpers.js'
import {
  NcDispatcher,
  type NcDispatcherDeps,
  type NcEventMediaRequest,
  type NcSendInput,
} from '../dispatcher.js'
import type { NcOutboxEntry, NcOutboxPayload } from '../outbox.js'

function makeEntry(payload: Partial<NcOutboxPayload> = {}): NcOutboxEntry {
  return {
    id: 'rule-1:trk-1:tgt-1',
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId: 104,
    recordKind: 'object-event',
    recordId: 'ev-1',
    trackId: 'trk-1',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 100,
    updatedAt: 100,
    payload: {
      ruleName: 'Dog barking',
      delivery: 'immediate',
      priority: 3,
      media: 'none',
      subject: {
        deviceId: 104,
        trackId: 'trk-1',
        eventId: 'ev-1',
        className: 'dog',
        label: 'Dog',
        confidence: 0.9,
        zones: [],
        timestamp: 1_753_000_000_000,
      },
      ...payload,
    },
  }
}

function setup(overrides: Partial<NcDispatcherDeps> = {}) {
  const sends: NcSendInput[] = []
  const log = makeLogRecorder()
  const dispatcher = new NcDispatcher({
    logger: log.logger,
    listTargets: async () => [
      { id: 'tgt-1', addonId: 'notifiers', name: 'My phone', kind: 'zentik', enabled: true },
    ],
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async () => [],
    getDeviceName: async () => null,
    now: () => 1_753_000_000_000 + 1_000,
    indexArtifact: async (_bytes, _mime, meta) => ({
      url: `https://hub/a/${meta.kind}`,
      artifactId: `id-${meta.kind}`,
    }),
    ...overrides,
  })
  return { dispatcher, sends, log }
}

const BASE_RESULT = {
  gif: null,
  source: 'produced' as const,
  startOffsetMs: -3000,
  endOffsetMs: 5000,
  profile: 'low' as const,
  video: 'copy' as const,
}

describe('NcDispatcher — event audio (planning#1172)', () => {
  it('attaches the audio after the gif and the clip', async () => {
    const { dispatcher, sends } = setup({
      renderEventMedia: async () => ({
        ...BASE_RESULT,
        mp4: new Uint8Array([9]),
        gif: new Uint8Array([8]),
        audio: new Uint8Array([7]),
      }),
    })
    await dispatcher.deliver(makeEntry({ mediaGif: true, mediaClip: true, mediaAudio: true }))
    const att = sends[0]?.notification.attachments ?? []
    expect(att.map((a) => a.mediaType)).toEqual(['gif', 'video', 'audio'])
    expect(att.at(-1)).toMatchObject({ mediaType: 'audio', mime: 'audio/mp4', name: 'event.m4a' })
  })

  it('an audio-only rule sends the audio and asks the render for it', async () => {
    const seen: NcEventMediaRequest[] = []
    const { dispatcher, sends } = setup({
      renderEventMedia: async (req) => {
        seen.push(req)
        return { ...BASE_RESULT, mp4: null, audio: new Uint8Array([7]) }
      },
    })
    await dispatcher.deliver(makeEntry({ mediaAudio: true }))
    expect(seen[0]?.wantAudio).toBe(true)
    expect(sends[0]?.notification.attachments?.map((a) => a.mediaType)).toEqual(['audio'])
  })

  it('logs why the audio is missing, with the device id, and still sends the rest', async () => {
    const { dispatcher, sends, log } = setup({
      renderEventMedia: async () => ({
        ...BASE_RESULT,
        mp4: new Uint8Array([9]),
        audio: null,
        audioOmitted: 'no-audio-track',
      }),
    })
    const result = await dispatcher.deliver(makeEntry({ mediaClip: true, mediaAudio: true }))
    expect(result.ok).toBe(true)
    expect(sends[0]?.notification.attachments?.map((a) => a.mediaType)).toEqual(['video'])
    const line = log.entries.find((e) => e.message === 'event audio omitted')
    expect(line?.extras).toMatchObject({
      tags: { deviceId: 104 },
      meta: { reason: 'no-audio-track' },
    })
  })

  it('a rule without mediaAudio never asks for it', async () => {
    const seen: NcEventMediaRequest[] = []
    const { dispatcher } = setup({
      renderEventMedia: async (req) => {
        seen.push(req)
        return { ...BASE_RESULT, mp4: new Uint8Array([9]) }
      },
    })
    await dispatcher.deliver(makeEntry({ mediaClip: true }))
    expect(seen[0]?.wantAudio ?? false).toBe(false)
  })
})
