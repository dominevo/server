/**
 * The boot load reads the hour table in PAGES, and a load that could not read
 * all of it never calls itself complete.
 *
 * The store serves a bounded number of rows per query whatever `limit` a caller
 * sends, and it tells the caller nothing: the answer is a short array. A load
 * that asked for the whole table in one query therefore mirrored only the
 * newest rows and believed it held the archive. Every older hour was unknown to
 * the process until a directory walk adopted it again, and until then the
 * eviction probe named hours the mirror could not resolve.
 *
 * What this file pins, each failing for its own reason:
 *
 *  1. a store with a per-query ceiling still yields a WHOLE mirror;
 *  2. a write and an eviction that land between two pages are both kept —
 *     the cursor is a key range, so nothing is skipped or repeated — and a row
 *     forgotten while its page was in flight does not come back;
 *  3. a page that fails leaves the load NOT complete, said out loud, and a
 *     retry finishes it;
 *  4. an hour holding more rows than a page is NOT complete, said out loud,
 *     and so is a store that does not bound a page by hour;
 *  5. eviction chooses, on the paged mirror, exactly what it chose on a mirror
 *     a directory walk had completed.
 */
import { describe, expect, it } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import { segmentRelPath } from '../../segment-path.js'
import type { SegmentRow } from '../../types.js'
import {
  type HourLister,
  type LedgerLoadPacing,
  RECORDING_SEGMENT_HOURS_COLLECTION,
  SegmentHourLedger,
} from '../segment-hour-ledger.js'
import { hourDirRelPath } from '../roots.js'
import { fakeSettingsStore, type FakeSettingsStore } from './fixtures/fake-settings-store.js'

const HOUR_MS = 3_600_000
const HOUR0 = Math.floor(1_700_000_000_000 / HOUR_MS) * HOUR_MS
const LOCATION = 'recordings:default'
const PROFILES = ['high', 'mid', 'low'] as const
const PER_HOUR = 2
const NOW = HOUR0 + 1_000 * HOUR_MS

interface Recorded {
  readonly level: 'debug' | 'info' | 'warn' | 'error'
  readonly message: string
}

function recordingLogger(lines: Recorded[]): IScopedLogger {
  const push =
    (level: Recorded['level']) =>
    (message: string): void => {
      lines.push({ level, message })
    }
  const logger = {
    debug: push('debug'),
    info: push('info'),
    warn: push('warn'),
    error: push('error'),
    child: () => logger,
  } as unknown as IScopedLogger
  return logger
}

function segment(deviceId: number, profile: string, startMs: number): SegmentRow {
  const bytes = 1_000_000 + (startMs % 1_000)
  return {
    deviceId,
    profile,
    startMs,
    durMs: 10_000,
    bytes,
    path: segmentRelPath(deviceId, profile, startMs, 10_000, bytes),
    locationId: LOCATION,
  }
}

/** Hour `h` is `h` hours BEFORE {@link HOUR0}: a larger `h` is an older hour. */
function segmentsOfHour(deviceId: number, profile: string, h: number): readonly SegmentRow[] {
  const out: SegmentRow[] = []
  for (let s = 0; s < PER_HOUR; s += 1) {
    out.push(segment(deviceId, profile, HOUR0 - h * HOUR_MS + s * 10_000))
  }
  return out
}

/** `hours` hours of one camera, one row per profile and hour, written the way
 *  the recorder writes them. */
async function writeArchive(hours: number, deviceId = 7): Promise<FakeSettingsStore> {
  const fake = fakeSettingsStore()
  const writer = new SegmentHourLedger({ store: fake.store, logger: recordingLogger([]) })
  await writer.declare()
  for (let h = 0; h < hours; h += 1) {
    for (const profile of PROFILES) {
      for (const row of segmentsOfHour(deviceId, profile, h)) await writer.recordSegment(row)
    }
  }
  return fake
}

/** A directory that holds exactly what {@link writeArchive} wrote. */
const listerOf =
  (hours: number): HourLister =>
  async (_locationId, deviceId, profile, hourStartMs) => {
    const h = (HOUR0 - hourStartMs) / HOUR_MS
    if (h < 0 || h >= hours) return []
    const rel = hourDirRelPath(deviceId, profile, hourStartMs)
    return segmentsOfHour(deviceId, profile, h).map((row) => {
      expect(row.path.startsWith(rel)).toBe(true)
      return row.path
    })
  }

function open(
  fake: FakeSettingsStore,
  lines: Recorded[],
  pacing: LedgerLoadPacing,
  listHour?: HourLister,
): SegmentHourLedger {
  return new SegmentHourLedger({
    store: fake.store,
    logger: recordingLogger(lines),
    now: () => NOW,
    loadPacing: pacing,
    ...(listHour ? { listHour } : {}),
  })
}

const keysOf = (ledger: SegmentHourLedger): readonly string[] =>
  ledger
    .snapshot()
    .map((row) => row.key)
    .toSorted()

const storedKeys = (fake: FakeSettingsStore): readonly string[] =>
  fake
    .rows(RECORDING_SEGMENT_HOURS_COLLECTION)
    .map((row) => row.id)
    .toSorted()

describe('the hour ledger loads in pages', () => {
  it('mirrors every row of a store that serves fewer rows per query than the table holds', async () => {
    const hours = 12
    const fake = await writeArchive(hours)
    fake.maxRowsPerQuery = 5
    const lines: Recorded[] = []
    const ledger = open(fake, lines, { pageSize: 5 })

    await ledger.load()

    expect(keysOf(ledger)).toEqual(storedKeys(fake))
    expect(ledger.snapshot()).toHaveLength(hours * PROFILES.length)
    expect(ledger.isComplete()).toBe(true)
    // The oldest hour is KNOWN: a walk of its directory creates nothing.
    const oldest = hours - 1
    const outcome = await ledger.adoptWalkedHour(
      7,
      'high',
      LOCATION,
      HOUR0 - oldest * HOUR_MS,
      segmentsOfHour(7, 'high', oldest).map((row) => row.path),
    )
    expect(outcome?.created).toBe(false)
    expect(lines.some((l) => /never held/.test(l.message))).toBe(false)
  })

  it('still mirrors everything when the store serves fewer rows than a page asks for', async () => {
    const fake = await writeArchive(9)
    // The ceiling is below the page: a short page must not read as the end.
    fake.maxRowsPerQuery = 4
    const ledger = open(fake, [], { pageSize: 50 })

    await ledger.load()

    expect(keysOf(ledger)).toEqual(storedKeys(fake))
    expect(ledger.isComplete()).toBe(true)
  })

  it('keeps a write and an eviction that land between two pages', async () => {
    const hours = 10
    const fake = await writeArchive(hours)
    const ledger = open(fake, [], { pageSize: 6 })
    // A new hour, above everything the load will ask about.
    const written = segment(7, 'high', HOUR0 + 5 * HOUR_MS)
    // Staged from the first page AND read again by the second, which is in
    // flight when this process appends to it.
    const appended = segment(7, 'high', HOUR0 - HOUR_MS + 30_000)
    // Staged from the first page, and evicted before the second is staged.
    const evicted = segmentsOfHour(7, 'mid', 0)
    fake.whileInFlight = async (answered) => {
      if (answered !== 2) return
      await ledger.recordSegment(written)
      await ledger.recordSegment(appended)
      await ledger.dropSegments(evicted)
    }

    await ledger.load()
    fake.whileInFlight = null

    // The mirror is exactly the table as it stands now: nothing skipped and
    // nothing repeated.
    expect(keysOf(ledger)).toEqual(storedKeys(fake))
    expect(ledger.snapshot()).toHaveLength(hours * PROFILES.length)
    expect(ledger.knowsHour(7, 'mid', LOCATION, HOUR0)).toBe(false)
    expect(ledger.knowsHour(7, 'high', LOCATION, HOUR0 + 5 * HOUR_MS)).toBe(true)
    expect(ledger.hourRow(7, 'high', LOCATION, HOUR0 - HOUR_MS)?.segments).toBe(PER_HOUR + 1)
    expect(ledger.isComplete()).toBe(true)
  })

  it('a row forgotten while its page is in flight does not come back', async () => {
    const fake = await writeArchive(4)
    const ledger = open(fake, [], { pageSize: 6 })
    await ledger.load()
    // A second load — what a retry is — reads the newest hours while this
    // process, which already holds them, evicts one: the page was read from
    // the store before the delete and still carries the row.
    const evicted = segmentsOfHour(7, 'low', 0)
    let armed = true
    fake.whileInFlight = async () => {
      if (!armed) return
      armed = false
      await ledger.dropSegments(evicted)
    }

    await ledger.load()
    fake.whileInFlight = null

    expect(ledger.knowsHour(7, 'low', LOCATION, HOUR0)).toBe(false)
    expect(keysOf(ledger)).toEqual(storedKeys(fake))
  })

  it('a page that fails leaves the load NOT complete and says so; a retry finishes it', async () => {
    const fake = await writeArchive(8)
    const lines: Recorded[] = []
    const ledger = open(fake, lines, { pageSize: 5 })
    fake.failAfter = 2

    await ledger.load()

    expect(ledger.hasLoaded()).toBe(false)
    expect(ledger.isComplete()).toBe(false)
    const failed = lines.find((l) => /ledger load failed/.test(l.message))
    expect(failed?.level).toBe('warn')
    expect(lines.some((l) => /segment-hour ledger loaded/.test(l.message))).toBe(false)

    fake.failAfter = null
    await ledger.load()

    expect(keysOf(ledger)).toEqual(storedKeys(fake))
    expect(ledger.isComplete()).toBe(true)
  })

  it('an hour holding more rows than a page is NOT complete, and says so', async () => {
    // Three rows per hour against a page of two: no page can hold one hour.
    const fake = await writeArchive(4)
    const lines: Recorded[] = []
    const ledger = open(fake, lines, { pageSize: 2 })

    await ledger.load()

    expect(ledger.hasLoaded()).toBe(true)
    expect(ledger.isComplete()).toBe(false)
    const cut = lines.find((l) => /more rows than one load page/.test(l.message))
    expect(cut?.level).toBe('warn')
    // It went on past the hour it could not finish: every hour is represented.
    const hoursHeld = new Set(ledger.snapshot().map((row) => row.hourStartMs))
    expect(hoursHeld.size).toBe(4)
  })

  it('a store that does not bound a page by hour ends the load instead of repeating it', async () => {
    const unbounded = async (hours: number): Promise<SegmentHourLedger> => {
      const fake = await writeArchive(hours)
      const inner = fake.store.query.query
      Object.defineProperty(fake.store.query, 'query', {
        value: (input: Parameters<typeof inner>[0]) =>
          inner({ ...input, filter: { ...input.filter, whereBetween: undefined } }),
      })
      const ledger = open(fake, lines, { pageSize: 12 })
      await ledger.load()
      return ledger
    }
    const lines: Recorded[] = []

    // Served less than a page: that is the table.
    const small = await unbounded(3)
    expect(small.snapshot()).toHaveLength(3 * PROFILES.length)
    expect(small.isComplete()).toBe(true)
    expect(lines.some((l) => /did not bound a load page/.test(l.message))).toBe(false)

    // Served a full page twice over: what lies past it is unknown.
    const large = await unbounded(8)
    expect(large.hasLoaded()).toBe(true)
    expect(large.isComplete()).toBe(false)
    expect(lines.find((l) => /did not bound a load page/.test(l.message))?.level).toBe('warn')
  })

  it('asks newest-first, bounded, over a key range that only moves down', async () => {
    const fake = await writeArchive(9)
    const ledger = open(fake, [], { pageSize: 7 })
    fake.queries.length = 0

    await ledger.load()

    const uppers: number[] = []
    for (const query of fake.queries) {
      expect(query.collection).toBe(RECORDING_SEGMENT_HOURS_COLLECTION)
      expect(query.columns).toBeUndefined()
      expect(query.filter?.offset).toBeUndefined()
      expect(query.filter?.limit).toBe(7)
      expect(query.filter?.orderBy).toEqual({ field: 'hourStartMs', direction: 'desc' })
      const upper = query.filter?.whereBetween?.['hourStartMs']?.[1]
      uppers.push(typeof upper === 'number' ? upper : Number.POSITIVE_INFINITY)
    }
    expect(fake.queries.length).toBeGreaterThan(1)
    for (let i = 1; i < uppers.length; i += 1) expect(uppers[i]).toBeLessThan(uppers[i - 1]!)
  })
})

describe('eviction on a paged mirror chooses what it chose after a walk (no hour more)', () => {
  it('names the same oldest segments, and streams the same archive, as a mirror a walk completed', async () => {
    const hours = 12
    const known = 3
    const target = 9 * 1_000_000
    const locations = new Set([LOCATION])

    // Before: the load held only the newest rows, and a directory walk adopted
    // every older hour before eviction could name it.
    const before = await writeArchive(hours)
    const walked = open(before, [], { rowCap: known * PROFILES.length }, listerOf(hours))
    await walked.load()
    expect(walked.snapshot()).toHaveLength(known * PROFILES.length)
    for (let h = known; h < hours; h += 1) {
      for (const profile of PROFILES) {
        const outcome = await walked.adoptWalkedHour(
          7,
          profile,
          LOCATION,
          HOUR0 - h * HOUR_MS,
          segmentsOfHour(7, profile, h).map((row) => row.path),
        )
        expect(outcome?.created).toBe(true)
      }
    }

    // After: the same table behind the same ceiling, loaded in pages.
    const after = await writeArchive(hours)
    after.maxRowsPerQuery = known * PROFILES.length
    const paged = open(after, [], { pageSize: known * PROFILES.length }, listerOf(hours))
    await paged.load()
    // The ceiling is the load's subject here; the readers below page far under
    // any ceiling a store applies.
    after.maxRowsPerQuery = null

    const chosenBefore = await walked.oldestSegments(locations, target)
    const chosenAfter = await paged.oldestSegments(locations, target)
    expect(chosenAfter.rows.length).toBeGreaterThan(0)
    expect(chosenAfter).toEqual(chosenBefore)

    const stream = async (ledger: SegmentHourLedger): Promise<readonly string[]> => {
      const out: string[] = []
      for await (const page of ledger.streamSegments({ deviceId: 7 })) {
        out.push(...page.map((row) => row.path))
      }
      return out
    }
    const streamedAfter = await stream(paged)
    expect(streamedAfter).toHaveLength(hours * PROFILES.length * PER_HOUR)
    expect(streamedAfter).toEqual(await stream(walked))
    // And the occupancy the mirror answers is the same archive, row for row.
    const account = (ledger: SegmentHourLedger): readonly string[] =>
      ledger
        .snapshot()
        .map((row) => `${row.key}:${row.segments}:${row.bytes}`)
        .toSorted()
    expect(account(paged)).toEqual(account(walked))
  })
})
