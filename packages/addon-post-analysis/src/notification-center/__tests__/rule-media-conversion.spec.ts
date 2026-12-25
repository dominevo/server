/**
 * The one-time conversion of the stored picture choices (planning#1553, D1249): each row of the
 * table in `rule-media-conversion.ts`, on the records store, with every other stored field,
 * retired ones included, compared before and after.
 */
import type { InMemoryRecords } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeLogRecorder } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { ncRecordKinds } from '../record-kinds.js'
import { NcRuleStore } from '../rule-store.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'

type Json = Readonly<Record<string, unknown>>

const DONE = 'stored rules converted to the clean picture choices'
const FAILED = 'stored rule picture choice not converted — it is read right meanwhile'

const DETECTION: Json = { delivery: 'immediate', conditions: { classes: ['person'] } }
const SENSOR: Json = { delivery: 'device-event', conditions: { sensorKinds: ['door'] } }
const SOUND: Json = {
  delivery: 'immediate',
  conditions: { audio: { labels: ['dog_bark'], hitPercent: 60, samplingSeconds: 10 } },
}
const SYSTEM: Json = {
  delivery: 'system-event',
  conditions: { systemEvent: { kinds: ['stream-offline'] } },
}

/** Every field here must come out of the conversion as it went in. */
function stored(kind: Json, media: Json): Json {
  return {
    name: 'a rule',
    enabled: true,
    targets: [{ targetId: 'tgt-1', params: { sound: 'bell' } }],
    throttle: { cooldownSec: 45, scope: 'rule-device' },
    priority: 4,
    createdBy: 'admin',
    createdAt: 1,
    updatedAt: 2,
    disabledTargetIds: ['tgt-1'],
    // A retired key the schema strips: the conversion is not what removes it.
    waitForEnhancement: true,
    ...kind,
    media,
  }
}

interface World {
  readonly records: InMemoryRecords
  readonly log: ReturnType<typeof makeLogRecorder>
  readonly store: NcRuleStore
  readonly media: (id: string) => unknown
}

async function worldOf(rows: Readonly<Record<string, Json>>): Promise<World> {
  const records = makeNcRecords()
  await records.records.declare(ncRecordKinds)
  for (const [id, data] of Object.entries(rows)) records.seed('rules', { id, data: { ...data } })
  const log = makeLogRecorder()
  const store = NcRuleStore.of(records.records, log.logger, () => 5_000)
  await store.load()
  return { records, log, store, media: (id) => ncTable(records, 'rules').get(id)?.['media'] }
}

const FOOTAGE = { gif: true, clip: true, clipPreRollSec: 7, clipSpeed: 3, profile: 'mid' }

describe('the stored picture choices, converted once', () => {
  it.each<[string, Json, Json, Json]>([
    ['the drawn scene', DETECTION, { image: 'scene-boxes' }, { image: 'clean' }],
    [
      'the two drawing flags beside a scene',
      DETECTION,
      { image: 'clean', showTriggerZone: true, showSubjectPath: true },
      { image: 'clean' },
    ],
    [
      'a flag beside a crop',
      DETECTION,
      { image: 'crop', showTriggerZone: true },
      { image: 'crop' },
    ],
    [
      'the triple beside an image',
      DETECTION,
      { image: 'crop', attach: 'best', frame: 'boxed' },
      { image: 'crop' },
    ],
    ['the triple alone, boxed', DETECTION, { attach: 'best', frame: 'boxed' }, { image: 'clean' }],
    ['the triple alone, cropped', DETECTION, { attach: 'best' }, { image: 'crop' }],
    ['the triple alone, no picture', DETECTION, { attach: 'none' }, { image: 'none' }],
    ['the triple on a sensor rule', SENSOR, { attach: 'best' }, { image: 'clean' }],
    ['the triple on a sound rule', SOUND, { attach: 'best' }, { image: 'clean' }],
    ['the triple on a system rule', SYSTEM, { attach: 'best' }, {}],
    ['a flag with no image', DETECTION, { showSubjectPath: true }, {}],
  ])('%s', async (_name, kind, before, after) => {
    const row = stored(kind, { ...before, ...FOOTAGE })
    const w = await worldOf({ r1: row })
    // Right in memory before anything is written.
    expect(w.store.get('r1')?.media).toEqual({ ...after, ...FOOTAGE })
    expect(w.media('r1')).toEqual({ ...before, ...FOOTAGE })

    await w.store.convertStoredMedia()
    expect(ncTable(w.records, 'rules').get('r1')).toEqual({
      ...row,
      media: { ...after, ...FOOTAGE },
    })
    expect(w.log.entries.filter((e) => e.message === DONE)).toMatchObject([
      { level: 'info', extras: { meta: { rules: 1 } } },
    ])
  })

  it('leaves alone a rule that needs nothing, an absent choice included, and says nothing', async () => {
    const rows = {
      crop: stored(DETECTION, { image: 'crop' }),
      none: stored(DETECTION, { image: 'none' }),
      absent: stored(DETECTION, { gif: true }),
      system: stored(SYSTEM, {}),
    }
    const w = await worldOf(rows)
    await w.store.convertStoredMedia()
    expect(Object.fromEntries(ncTable(w.records, 'rules'))).toEqual(rows)
    expect(w.log.entries.some((e) => e.message === DONE)).toBe(false)
  })

  it('a rule saved during the conversion keeps that save, is named, and the other rules still convert', async () => {
    const w = await worldOf({
      a: stored(DETECTION, { image: 'scene-boxes' }),
      b: stored(DETECTION, { image: 'scene-boxes' }),
    })
    const kind = w.records.records.kind(ncRecordKinds.rules)
    // Someone else saves row `a` between the conversion's read and its write. The write goes through
    // exactly as the store asked it: only the revision it names can keep their choice.
    const patch = kind.patch.bind(kind)
    vi.spyOn(kind, 'patch').mockImplementation(async (id, partial, opts) => {
      if (id === 'a') await patch('a', { media: { image: 'crop' } })
      return patch(id, partial, opts)
    })
    const store = new NcRuleStore({ logger: w.log.logger, kind })
    await store.load()
    await store.convertStoredMedia()
    expect(w.media('a')).toEqual({ image: 'crop' })
    expect(store.get('a')?.media).toEqual({ image: 'clean' })
    expect(w.media('b')).toEqual({ image: 'clean' })
    expect(w.log.entries.filter((e) => e.message === FAILED)).toMatchObject([
      { level: 'warn', extras: { meta: { ruleId: 'a' } } },
    ])
    expect(w.log.entries.filter((e) => e.message === DONE)).toMatchObject([
      { extras: { meta: { rules: 1 } } },
    ])
  })

  it('counts the rules once, and a second run writes nothing', async () => {
    const w = await worldOf({
      a: stored(DETECTION, { image: 'scene-boxes' }),
      b: stored(DETECTION, { image: 'crop', showTriggerZone: true }),
      c: stored(DETECTION, { image: 'clean' }),
    })
    await w.store.convertStoredMedia()
    const revs = [...(w.records.tables.get('rules')?.values() ?? [])].map((r) => r.rev)
    await w.store.convertStoredMedia()
    expect([...(w.records.tables.get('rules')?.values() ?? [])].map((r) => r.rev)).toEqual(revs)
    expect(w.log.entries.filter((e) => e.message === DONE)).toMatchObject([
      { extras: { meta: { rules: 2 } } },
    ])
  })
})
