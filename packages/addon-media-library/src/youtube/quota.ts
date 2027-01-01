/**
 * What the home spent of Google's two daily allowances, per key and per Pacific day, kept in the
 * store so a restart does not forget it. Numbers of the official page
 * (https://developers.google.com/youtube/v3/determine_quota_cost, read 1 Jan 2027): `search.list`
 * has a bucket of its own, 100 calls a day; every other read costs 1 of 10,000 units; each further
 * page costs again; both come back at midnight Pacific Time.
 */
import { createHash } from 'node:crypto'
import type { YoutubeQuota } from '@dominevo/types'
import type { LibraryDb } from '../db.js'
import {
  QuotaRowSchema,
  type QuotaRow,
  ShareRowSchema,
  type ShareRow,
  YT_QUOTA,
  YT_SHARES,
} from './rows.js'

export const SEARCHES_PER_DAY = 100
export const READS_PER_DAY = 10_000
/** One person's share of the home's day: half of each allowance, so nobody ends it alone. */
export const PERSON_SEARCHES_PER_DAY = 50
export const PERSON_READS_PER_DAY = 5_000
/** Rows of days gone are kept this long, then removed. */
const KEPT_DAYS_MS = 30 * 24 * 60 * 60 * 1000

export type QuotaBucket = 'searches' | 'reads'

const PACIFIC = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

interface PacificClock {
  readonly day: string
  readonly secondsIntoDay: number
}

function pacificClock(at: number): PacificClock {
  const parts = new Map<string, string>(
    PACIFIC.formatToParts(new Date(at)).map((part) => [part.type, part.value]),
  )
  const read = (type: string): string => parts.get(type) ?? '00'
  return {
    day: `${read('year')}-${read('month')}-${read('day')}`,
    secondsIntoDay:
      Number(read('hour')) * 3600 + Number(read('minute')) * 60 + Number(read('second')),
  }
}

/** The Pacific calendar day `at` falls in, `YYYY-MM-DD`. */
export function pacificDay(at: number): string {
  return pacificClock(at).day
}

/** Epoch ms of the next midnight Pacific Time after `at`, across a clock change too. */
export function nextPacificMidnight(at: number): number {
  const today = pacificDay(at)
  // A day is 23 to 25 hours long there: aim at it, then step to the first second of the next day.
  let guess = at + (86_400 - pacificClock(at).secondsIntoDay) * 1000
  while (pacificDay(guess) === today) guess += 60_000
  while (pacificDay(guess - 1000) !== today) guess -= 1000
  return guess - (guess % 1000)
}

/** A name for a key that is not the key: the counts of one key are told from another's by it. */
export function keyIdOf(apiKey: string): string {
  return createHash('sha256').update(`youtube-key:${apiKey}`).digest('hex').slice(0, 16)
}

function emptyRow(keyId: string, day: string): QuotaRow {
  return { keyId, day, searches: 0, reads: 0, searchesRefused: false, readsRefused: false }
}

export class QuotaLedger {
  private writing: Promise<void> = Promise.resolve()

  constructor(
    private readonly db: LibraryDb,
    private readonly now: () => number,
    private readonly onInvalid: (message: string) => void,
  ) {}

  private async row(keyId: string): Promise<QuotaRow> {
    const day = pacificDay(this.now())
    const [stored] = await this.db.query(YT_QUOTA, { where: { keyId, day }, limit: 1 })
    if (stored === undefined) return emptyRow(keyId, day)
    const parsed = QuotaRowSchema.safeParse(stored)
    if (parsed.success) return parsed.data
    this.onInvalid(parsed.error.message)
    // Counts that cannot be read are not "nothing spent": the day is closed for this key.
    return { ...emptyRow(keyId, day), searchesRefused: true, readsRefused: true }
  }

  private left(row: QuotaRow, bucket: QuotaBucket): number {
    if (bucket === 'searches') {
      return row.searchesRefused ? 0 : Math.max(0, SEARCHES_PER_DAY - row.searches)
    }
    return row.readsRefused ? 0 : Math.max(0, READS_PER_DAY - row.reads)
  }

  /** What is left today of one allowance of the key. */
  async remaining(keyId: string, bucket: QuotaBucket): Promise<number> {
    return this.left(await this.row(keyId), bucket)
  }

  /** The day's counts of the key, as the app shows them. */
  async snapshot(keyId: string): Promise<YoutubeQuota> {
    const row = await this.row(keyId)
    return {
      searches: {
        used: row.searchesRefused ? SEARCHES_PER_DAY : Math.min(row.searches, SEARCHES_PER_DAY),
        limit: SEARCHES_PER_DAY,
      },
      reads: {
        used: row.readsRefused ? READS_PER_DAY : Math.min(row.reads, READS_PER_DAY),
        limit: READS_PER_DAY,
      },
      resetsAt: nextPacificMidnight(this.now()),
    }
  }

  private change(keyId: string, patch: (row: QuotaRow) => QuotaRow): Promise<void> {
    const next = this.writing.then(async () => {
      const row = patch(await this.row(keyId))
      await this.db.upsertMany(YT_QUOTA, ['keyId', 'day'], [row])
    })
    this.writing = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  /**
   * Take one call of the allowance BEFORE it is sent, in one step with the check: two callers at
   * once cannot both take the last one. `false` when fewer than `floor + 1` are left.
   */
  async reserve(keyId: string, bucket: QuotaBucket, floor = 0): Promise<boolean> {
    let taken = false
    await this.change(keyId, (row) => {
      if (this.left(row, bucket) <= floor) return row
      taken = true
      return { ...row, [bucket]: row[bucket] + 1 }
    })
    return taken
  }

  /** Give a reserved call back: the request never left this machine, so Google counted nothing. */
  giveBack(keyId: string, bucket: QuotaBucket): Promise<void> {
    return this.change(keyId, (row) => ({ ...row, [bucket]: Math.max(0, row[bucket] - 1) }))
  }

  /** Google itself said the allowance is used up: closed until the day turns, whatever we counted. */
  markFinished(keyId: string, bucket: QuotaBucket): Promise<void> {
    return this.change(keyId, (row) =>
      bucket === 'searches' ? { ...row, searchesRefused: true } : { ...row, readsRefused: true },
    )
  }

  /** Remove the rows of days long gone. Answers how many days were looked at and removed. */
  async sweep(): Promise<number> {
    const cutoff = pacificDay(this.now() - KEPT_DAYS_MS)
    const rows = await this.db.query(YT_QUOTA, {
      orderBy: { field: 'day', direction: 'asc' },
      limit: 1000,
    })
    const old = [
      ...new Set(rows.map((row) => row['day']).filter((day) => typeof day === 'string')),
    ].filter((day) => day < cutoff)
    if (old.length === 0) return 0
    return this.db.deleteWhere(YT_QUOTA, { whereIn: { day: old } })
  }
}

const PERSON_LIMIT: Readonly<Record<QuotaBucket, number>> = {
  searches: PERSON_SEARCHES_PER_DAY,
  reads: PERSON_READS_PER_DAY,
}

/**
 * What each person asked for of the home's day, per Pacific day, in the store. A person past their
 * share is refused by name while everybody else goes on; the scheduled read belongs to nobody and
 * is not counted here.
 */
export class PersonShares {
  private writing: Promise<void> = Promise.resolve()

  constructor(
    private readonly db: LibraryDb,
    private readonly now: () => number,
    private readonly onInvalid: (message: string) => void,
  ) {}

  private async row(userId: string): Promise<ShareRow> {
    const day = pacificDay(this.now())
    const [stored] = await this.db.query(YT_SHARES, { where: { userId, day }, limit: 1 })
    if (stored === undefined) return { userId, day, searches: 0, reads: 0 }
    const parsed = ShareRowSchema.safeParse(stored)
    if (parsed.success) return parsed.data
    this.onInvalid(parsed.error.message)
    // A count that cannot be read is not "nothing asked": the person's day is closed.
    return { userId, day, searches: PERSON_SEARCHES_PER_DAY, reads: PERSON_READS_PER_DAY }
  }

  private change(userId: string, patch: (row: ShareRow) => ShareRow): Promise<void> {
    const next = this.writing.then(async () => {
      const row = patch(await this.row(userId))
      await this.db.upsertMany(YT_SHARES, ['userId', 'day'], [row])
    })
    this.writing = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  async used(userId: string, bucket: QuotaBucket): Promise<number> {
    return (await this.row(userId))[bucket]
  }

  /** Take one call of the person's share, in one step with the check. `false`: the share is used. */
  async reserve(userId: string, bucket: QuotaBucket): Promise<boolean> {
    let taken = false
    await this.change(userId, (row) => {
      if (row[bucket] >= PERSON_LIMIT[bucket]) return row
      taken = true
      return { ...row, [bucket]: row[bucket] + 1 }
    })
    return taken
  }

  giveBack(userId: string, bucket: QuotaBucket): Promise<void> {
    return this.change(userId, (row) => ({ ...row, [bucket]: Math.max(0, row[bucket] - 1) }))
  }

  async removePerson(userId: string): Promise<void> {
    await this.db.deleteWhere(YT_SHARES, { where: { userId } })
  }

  /** Remove the rows of days long gone. */
  async sweep(): Promise<number> {
    const cutoff = pacificDay(this.now() - KEPT_DAYS_MS)
    const rows = await this.db.query(YT_SHARES, {
      orderBy: { field: 'day', direction: 'asc' },
      limit: 1000,
    })
    const old = [
      ...new Set(rows.map((row) => row['day']).filter((day) => typeof day === 'string')),
    ].filter((day) => day < cutoff)
    if (old.length === 0) return 0
    return this.db.deleteWhere(YT_SHARES, { whereIn: { day: old } })
  }
}
