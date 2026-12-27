import type { ArtifactOwner, PeerBytesOfferResult, PeerBytesTicket } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  NcArtifactIndex,
  type NcArtifactIndexInput,
  type NcArtifactPublishMeta,
} from '../artifact-index.js'
import {
  type HubArtifactsApi,
  NcHubArtifactPlane,
  type NcHubArtifactPlaneDeps,
} from '../hub-artifact-plane.js'
import { NC_ADMIN_ONLY_READER } from '../media-read-policy.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const STORED = `art_${'S'.repeat(22)}`
const TICKET: PeerBytesTicket = {
  url: 'http://127.0.0.1:1/x',
  hostNodeId: 'hub',
  expiresAtMs: 1,
  declaredBytes: 3,
}

const META: NcArtifactPublishMeta = {
  kind: 'event-still',
  deviceId: 12,
  deviceIds: [12],
  capturedAt: 1,
  ruleId: 'r1',
  ruleName: 'Rule',
  readerUserIds: ['alice'],
  ownerUserId: 'bob',
}

interface Harness {
  readonly plane: NcHubArtifactPlane
  readonly calls: string[]
  readonly imports: Array<Parameters<HubArtifactsApi['importTicket']['mutate']>[0]>
  readonly owners: ArtifactOwner[]
  /** What the index was asked to file. */
  readonly filed: NcArtifactIndexInput[]
  readonly logger: ReturnType<typeof spyLogger>
}

function spyLogger() {
  const warn = vi.fn()
  const logger = {
    debug: () => {},
    info: () => {},
    warn,
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  return Object.assign(logger, { warnSpy: warn })
}

function harness(over: {
  readonly offer?: PeerBytesOfferResult
  readonly imported?: Awaited<ReturnType<HubArtifactsApi['importTicket']['mutate']>>
  readonly recorded?: boolean
  readonly committed?: readonly string[]
  readonly readersOfTargets?: NcHubArtifactPlaneDeps['readersOfTargets']
}): Harness {
  const calls: string[] = []
  const imports: Harness['imports'] = []
  const owners: ArtifactOwner[] = []
  const filed: NcArtifactIndexInput[] = []
  const logger = spyLogger()
  const api: HubArtifactsApi = {
    importTicket: {
      mutate: async (input) => {
        calls.push('import')
        imports.push(input)
        return over.imported ?? { ok: true, artifact: { id: STORED, sizeBytes: 3 } }
      },
    },
    setOwned: {
      mutate: async (input) => {
        calls.push(input.ids.length === 0 ? 'release' : 'commit')
        owners.push(input.owner)
        return { committed: input.ids.length === 0 ? [] : (over.committed ?? input.ids) }
      },
    },
    mintLink: { mutate: async () => ({ ok: false, reason: 'unknown' }) },
  }
  const real = new NcArtifactIndex({
    records: makeNcRecords().records,
    logger,
    release: async () => true,
    retentionMs: 1000,
    ruleOf: () => null,
  })
  const index: Pick<NcArtifactIndex, 'record'> = {
    record: async (input) => {
      calls.push('record')
      filed.push(input)
      return over.recorded === false ? null : real.record(input)
    },
  }
  const plane = new NcHubArtifactPlane({
    api,
    peerBytes: {
      offerBuffer: async () => {
        calls.push('offer')
        return over.offer ?? { kind: 'ticket', ticket: TICKET }
      },
    },
    index,
    ownerAddonId: 'post-analysis',
    logger,
    listEndpoints: async () => [],
    ...(over.readersOfTargets !== undefined ? { readersOfTargets: over.readersOfTargets } : {}),
  })
  return { plane, calls, imports, owners, filed, logger }
}

describe('a producer names its rule targets, not the readers', () => {
  const PRODUCER_META: NcArtifactPublishMeta = {
    kind: 'timelapse',
    deviceId: 12,
    deviceIds: [12],
    capturedAt: 1,
    ruleId: 'r1',
    ruleName: 'Rule',
    ownerUserId: 'bob',
    targetIds: ['t-alice', 't-carol'],
  }

  it('files the body readable by the owners of the rule targets, and by the rule owner', async () => {
    const h = harness({ readersOfTargets: async () => ['alice', 'carol'] })
    await h.plane.publishIndexed(new Uint8Array([1, 2, 3]), 'image/jpeg', PRODUCER_META)
    const read = h.imports[0]!.read
    expect(read).toEqual({ kind: 'users', userIds: ['alice', 'carol', 'bob'] })
    expect(h.filed[0]).toMatchObject({ readerUserIds: ['alice', 'carol'], ownerUserId: 'bob' })
  })

  it('without a target catalog the body is readable by the rule owner only, and says so', async () => {
    const h = harness({})
    await h.plane.publishIndexed(new Uint8Array([1, 2, 3]), 'image/jpeg', PRODUCER_META)
    expect(h.imports[0]!.read).toEqual({ kind: 'users', userIds: ['bob'] })
    expect(
      h.logger.warnSpy.mock.calls.some((c) => String(c[0]).includes('no target catalog')),
    ).toBe(true)
  })
})

describe('NcHubArtifactPlane.publishIndexed', () => {
  it('imports, records in the index, then commits — in that order', async () => {
    const h = harness({})
    const out = await h.plane.publishIndexed(new Uint8Array([1, 2, 3]), 'image/jpeg', META)
    expect(out).toEqual({ artifactId: STORED })
    expect(h.calls).toEqual(['offer', 'import', 'record', 'commit'])
  })

  it('files the body for the recipients and the owner only, never signed-in', async () => {
    const h = harness({})
    await h.plane.publishIndexed(new Uint8Array([1]), 'image/jpeg', META)
    expect(h.imports[0]?.read).toEqual({ kind: 'users', userIds: ['alice', 'bob'] })
    expect(h.imports[0]?.placement).toBe('media')
    expect(h.imports[0]?.deviceId).toBe(12)
  })

  it('a delivery that names nobody is reachable by the admin-only placeholder alone', async () => {
    const h = harness({})
    const { ownerUserId: _o, readerUserIds: _r, ...bare } = META
    await h.plane.publishIndexed(new Uint8Array([1]), 'image/jpeg', bare)
    expect(h.imports[0]?.read).toEqual({ kind: 'users', userIds: [NC_ADMIN_ONLY_READER] })
  })

  it('commits under the same owner record the row names', async () => {
    const h = harness({})
    await h.plane.publishIndexed(new Uint8Array([1]), 'image/jpeg', META)
    expect(h.owners[0]?.recordId).toMatch(/^ncm_/)
    expect(h.owners[0]).toEqual(h.imports[0]?.owner)
  })

  it('releases the body again when the index would not take the row', async () => {
    const h = harness({ recorded: false })
    const out = await h.plane.publishIndexed(new Uint8Array([1]), 'image/jpeg', META)
    expect(out).toEqual({ artifactId: null })
    expect(h.calls).toEqual(['offer', 'import', 'record', 'release'])
  })

  it('logs a refusal of the hub store with the camera and publishes nothing', async () => {
    const h = harness({ imported: { ok: false, reason: 'quota', detail: 'full' } })
    const out = await h.plane.publishIndexed(new Uint8Array([1]), 'image/jpeg', META)
    expect(out).toEqual({ artifactId: null })
    expect(h.calls).toEqual(['offer', 'import'])
    expect(h.logger.warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('refused'),
      expect.objectContaining({ tags: { deviceId: 12 } }),
    )
  })

  it('logs a refused offer with the camera', async () => {
    const h = harness({
      offer: { kind: 'refused', code: 'offer-exhausted', detail: 'busy' },
    })
    const out = await h.plane.publishIndexed(new Uint8Array([1]), 'image/jpeg', META)
    expect(out).toEqual({ artifactId: null })
    expect(h.calls).toEqual(['offer'])
    expect(h.logger.warnSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ tags: { deviceId: 12 } }),
    )
  })

  it('answers null, never an id, when the commit did not take the body', async () => {
    const h = harness({ committed: [] })
    const out = await h.plane.publishIndexed(new Uint8Array([1]), 'image/jpeg', META)
    expect(out).toEqual({ artifactId: null })
    expect(h.logger.warnSpy).toHaveBeenCalled()
  })

  it('refuses a type the hub store does not take, logged, without offering the bytes', async () => {
    const h = harness({})
    const out = await h.plane.publishIndexed(new Uint8Array([1]), 'application/zip', META)
    expect(out).toEqual({ artifactId: null })
    expect(h.calls).toEqual([])
    expect(h.logger.warnSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ tags: { deviceId: 12 } }),
    )
  })
})
