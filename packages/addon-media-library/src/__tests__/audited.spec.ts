import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type AuditEvent, type AuditWriter } from '../audit-ledger.js'
import { FollowService } from '../follow-service.js'
import { idleCollections } from './collection-world.js'
import { LibraryStore } from '../library-store.js'
import { MatchGate } from '../match-gate.js'
import { createPinActions } from '../pin-actions.js'
import { audited, createMediaLibraryProvider } from '../provider.js'
import { ScanController } from '../scan-controller.js'
import { StreamingSearch } from '../streaming.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, recordingAudit, recordingLogger, type RealDb } from './helpers.js'

describe('audited()', () => {
  it('returns the result of the action unchanged and writes one ok row', async () => {
    const audit = recordingAudit()
    const result = { started: true, nested: { n: 1 } }
    const out = await audited(audit, { action: 'x', actor: 'u1' }, async () => result)
    expect(out).toBe(result)
    expect(audit.events).toEqual([{ action: 'x', actorUserId: 'u1', outcome: 'ok' }])
  })

  it('rethrows the SAME error object and writes a failed row with its message', async () => {
    const audit = recordingAudit()
    const boom = new Error('quota exhausted')
    const caught = await audited(audit, { action: 'x' }, async () => {
      throw boom
    }).catch((error: unknown) => error)
    expect(caught).toBe(boom)
    expect(audit.events).toEqual([{ action: 'x', outcome: 'failed', reason: 'quota exhausted' }])
  })

  it('a record that rejects is swallowed and the action still returns', async () => {
    const refusing: AuditWriter = {
      record: async () => {
        throw new Error('store refused')
      },
    }
    await expect(audited(refusing, { action: 'x' }, async () => 7)).resolves.toBe(7)
  })

  it('an answer that did nothing is skipped with its reason, never ok', async () => {
    const audit = recordingAudit()
    const out = await audited(
      audit,
      { action: 'x' },
      async () => ({ done: false }),
      (r) => (r.done ? undefined : 'nothing-to-do'),
    )
    expect(out).toEqual({ done: false })
    expect(audit.events).toEqual([{ action: 'x', outcome: 'skipped', reason: 'nothing-to-do' }])
  })
})

describe('the audit rows of the wrapped actions, over the real store', () => {
  let real: RealDb
  let store: LibraryStore
  const logger = recordingLogger()

  beforeEach(async () => {
    real = await openRealDb()
    store = new LibraryStore(real.db, logger)
    await store.init()
  })
  afterEach(() => real.close())

  const provider = (audit: AuditWriter, scans: ScanController) => {
    const refused = async (): Promise<never> => {
      throw new Error('upstream refused')
    }
    const follows = new FollowService({
      db: real.db,
      logger,
      now: () => 1,
      tmdb: refused,
      seriesRoots: refused,
      movieRoots: refused,
      tmdbClient: refused,
      libraryRoots: refused,
      rescan: () => false,
    })
    return createMediaLibraryProvider(
      store,
      scans,
      new StreamingSearch({
        config: refused,
        client: () => {
          throw new Error('not used')
        },
        library: refused,
        defaultLanguage: () => 'en',
        logger,
        now: () => 1,
      }),
      { search: refused, fetch: refused, quota: refused },
      follows,
      idleCollections(follows),
      { secret: async () => 's', now: () => 1 },
      async () => [{ id: 'kid', username: 'Kid' }],
      audit,
    )
  }
  const scansOf = () =>
    new ScanController(scanRig(real.db, logger).deps, async () => ARR_SOURCES, logger)
  const only = (audit: { readonly events: AuditEvent[] }, action: string): AuditEvent[] =>
    audit.events.filter((e) => e.action === action)

  it('rescan: the first start is ok, a start while one runs is skipped with its reason', async () => {
    const audit = recordingAudit()
    const p = provider(audit, scansOf())
    expect(await p.rescan({})).toEqual({ started: true })
    expect(await p.rescan({})).toEqual({ started: false })
    expect(only(audit, 'rescan').map((e) => [e.outcome, e.reason])).toEqual([
      ['ok', undefined],
      ['skipped', 'scan-already-running'],
    ])
  })

  it('follow that the upstream refuses: a failed row with its subject and reason, and the error is rethrown', async () => {
    const audit = recordingAudit()
    const p = provider(audit, scansOf())
    await expect(p.follow({ tmdbId: 1399 })).rejects.toThrow()
    const [row] = only(audit, 'follow')
    expect(row).toMatchObject({
      outcome: 'failed',
      subject: { kind: 'series', id: '1399' },
    })
    expect(row?.reason).toBeTruthy()
  })

  it('pin and clear: ok rows with the subject, and a pin that was REFUSED is skipped with the refusal', async () => {
    const audit = recordingAudit()
    const actions = createPinActions({
      db: real.db,
      audit,
      gate: new MatchGate(),
      logger: recordingLogger(),
    })
    const pinned = await actions.setPinnedMatch({
      path: '/mnt/tv/Alpha',
      kind: 'series',
      tvdbId: 1,
      tmdbId: null,
    })
    expect(pinned).toEqual({ path: '/mnt/tv/Alpha', pinned: true, reason: null, replaced: 0 })
    const refused = await actions.setPinnedMatch({
      path: '/mnt/movies/Gamma (2019)',
      kind: 'movie',
      tvdbId: null,
      tmdbId: 5,
    })
    expect(refused).toEqual({
      path: '/mnt/movies/Gamma (2019)',
      pinned: false,
      reason: 'movie-pin-needs-file',
      replaced: 0,
    })
    expect(await actions.clearPinnedMatch({ path: '/mnt/tv/Alpha' })).toEqual({
      path: '/mnt/tv/Alpha',
      pinned: false,
    })
    expect(
      audit.events.map((e) => [e.action, e.outcome, e.reason, e.subject?.id ?? e.detail?.['path']]),
    ).toEqual([
      ['pin-match', 'ok', undefined, '/mnt/tv/Alpha'],
      ['pin-match', 'skipped', 'movie-pin-needs-file', '/mnt/movies/Gamma (2019)'],
      ['clear-match', 'ok', undefined, '/mnt/tv/Alpha'],
    ])
  })
})
