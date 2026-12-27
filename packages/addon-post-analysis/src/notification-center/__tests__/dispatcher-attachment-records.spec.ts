/** A delivery records every file it attached by kind, a file the hub could not store included (planning#1289). */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcArtifactPublishMeta } from '../artifact-index.js'
import { NcDispatcher, type NcDispatcherDeps } from '../dispatcher.js'
import type { NcOutboxEntry } from '../outbox.js'

const AT = 1_753_000_000_000

function entry(): NcOutboxEntry {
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
      mediaGif: true,
      mediaClip: true,
      subject: {
        deviceId: 104,
        trackId: 'trk-1',
        eventId: 'ev-1',
        className: 'dog',
        zones: [],
        timestamp: AT,
      },
    },
  }
}

function dispatcher(overrides: Partial<NcDispatcherDeps>): NcDispatcher {
  return new NcDispatcher({
    logger: makeSilentLogger(),
    listTargets: async () => [
      { id: 'tgt-1', addonId: 'notifiers', name: 'My phone', kind: 'zentik', enabled: true },
    ],
    send: async () => ({ success: true }),
    getMediaForOwner: async () => [],
    getDeviceName: async () => null,
    now: () => AT + 1_000,
    renderEventMedia: async () => ({
      gif: new Uint8Array([8]),
      mp4: new Uint8Array([9]),
      audio: null,
      source: 'produced',
      startOffsetMs: -3000,
      endOffsetMs: 5000,
      profile: 'low',
      video: 'copy',
    }),
    ...overrides,
  })
}

describe('NcDispatcher — attachment records', () => {
  it('names each stored file by its kind, in the order shipped', async () => {
    const result = await dispatcher({
      indexArtifact: async (_b, _m, meta) => ({
        url: 'https://hub/a',
        artifactId: `id-${meta.kind}`,
      }),
    }).deliver(entry())
    expect(result).toMatchObject({
      ok: true,
      attachments: [
        { kind: 'gif', artifactId: 'id-event-gif' },
        { kind: 'clip', artifactId: 'id-event-clip' },
      ],
    })
  })

  it('keeps a file the hub could not store, by kind and without an id', async () => {
    const result = await dispatcher({
      indexArtifact: async (_b, _m, meta) =>
        meta.kind === 'event-clip'
          ? { url: null, artifactId: null }
          : { url: 'https://hub/a', artifactId: `id-${meta.kind}` },
    }).deliver(entry())
    expect(result).toMatchObject({
      ok: true,
      attachments: [{ kind: 'gif', artifactId: 'id-event-gif' }, { kind: 'clip' }],
    })
  })

  it('files each one with whose it is and who received it', async () => {
    const filed: NcArtifactPublishMeta[] = []
    const sent = entry()
    await dispatcher({
      listTargets: async () => [
        {
          id: 'tgt-1',
          addonId: 'notifiers',
          name: 'My phone',
          kind: 'zentik',
          enabled: true,
          ownerUserId: 'anna',
        },
      ],
      indexArtifact: async (_b, _m, meta) => {
        filed.push(meta)
        return { artifactId: `id-${meta.kind}` }
      },
    }).deliver({ ...sent, payload: { ...sent.payload, gateOwner: 'anna' } })
    expect(filed).toHaveLength(2)
    for (const meta of filed) {
      expect(meta).toMatchObject({ gateOwner: 'anna', readerUserIds: ['anna'] })
    }
  })
})
