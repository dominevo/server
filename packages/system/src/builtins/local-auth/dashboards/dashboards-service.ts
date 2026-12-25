/**
 * The dashboards of the hub (planning#765): the provider of the `dashboards` cap and the cleanup
 * around it. Contract: a dashboard the caller may not open is `not-found`; an invalid document is
 * answered, not thrown; the order of the checks in `update` is not-found, not-allowed, conflict,
 * invalid, devices, readings.
 *
 * Every write, and every write of a dashboard's grants, runs one at a time and re-reads that
 * dashboard into the index. A re-read that fails takes the dashboard OUT of the index: what cannot
 * be read opens nothing.
 */
import {
  type CapCaller,
  type Dashboard,
  type DashboardAccess,
  type DashboardContent,
  DashboardContentSchema,
  type DashboardPersonName,
  type DashboardReading,
  type DashboardRefused,
  DASHBOARDS_PER_OWNER,
  type DashboardSummary,
  devicesOfDashboard,
  devicesOnlyRead,
  errMsg,
  type IDashboardsProvider,
  type IScopedLogger,
  newAutoWidgets,
  type OfferedFields,
  offeredKey,
  readingsOfDashboard,
  unreadableAutoWidgets,
  userError,
} from '@dominevo/types'
import { randomBytes } from 'node:crypto'
import { type DeviceUses, refusalOf, risesBetween, sightOf } from './device-check.js'
import type { DashboardPerson, PersonDeviceReach, PersonDeviceReachOf } from './device-reach.js'
import { type DashboardHeading, DashboardIndex } from './dashboard-index.js'
import {
  type DashboardRows,
  type DashboardShares,
  levelsOf,
  type StoredDashboard,
} from './dashboard-rows.js'
import { dropDevices } from './drop-devices.js'
import { type ConditionReads, judgeConditions } from './judge-conditions.js'
import type { DashboardBody } from './record-kinds.js'

/** One `dashboards.changed` hint, and the people it is for besides the administrators. */
export interface DashboardChange {
  readonly id: string
  readonly revision: number
  readonly people: ReadonlySet<string>
}

/** What an account is called. */
export interface AccountName {
  readonly username: string
  readonly displayName: string | null
}

/** The users that exist, read from the store at each call. */
export type LiveUserIds = () => Promise<ReadonlySet<string>>

export interface DashboardsDeps {
  readonly rows: DashboardRows
  readonly shares: DashboardShares
  /** The caller's stored row, read now. `null` = unknown or disabled: no reach, no new dashboard. */
  readonly person: (userId: string) => Promise<DashboardPerson | null>
  /** Read now; `null` = no such account. */
  readonly nameOf: (userId: string) => Promise<AccountName | null>
  /** Resolved per call; `null` = the hub has not published it yet. */
  readonly reachOf: () => PersonDeviceReachOf | null
  /** What visibility conditions are read from; `null` = this node cannot read states yet. */
  readonly conditionReads: () => ConditionReads | null
  readonly changed: (change: DashboardChange) => void
  readonly logger: IScopedLogger
  readonly now?: () => number
  readonly newId?: () => string
}

type Caller = Pick<CapCaller, 'userId' | 'isAdmin'>
type Parsed =
  | { readonly ok: true; readonly content: DashboardContent }
  | { readonly ok: false; readonly refused: Extract<DashboardRefused, { code: 'invalid' }> }

/** What a stored document already names: only what rises over it is judged again. */
interface Named {
  readonly uses: DeviceUses
  /** Only read, by a visibility condition or a computed value, which open nothing. */
  readonly onlyRead: ReadonlySet<number>
}

const namedBy = (stored: DashboardContent | null): Named =>
  stored === null
    ? { uses: new Map(), onlyRead: new Set() }
    : { uses: devicesOfDashboard(stored), onlyRead: devicesOnlyRead(stored) }

/** The fields `next` reads and `stored` does not. */
function newReadings(
  stored: DashboardContent | null,
  next: DashboardContent,
): readonly DashboardReading[] {
  const keyOf = ({ deviceId, cap, path }: DashboardReading): string =>
    `${deviceId}|${offeredKey(cap, path)}`
  const known = new Set(stored === null ? [] : readingsOfDashboard(stored).map(keyOf))
  return readingsOfDashboard(next).filter((reading) => !known.has(keyOf(reading)))
}

const NOT_FOUND = { status: 'not-found' } as const
const NOT_ALLOWED = { status: 'refused', code: 'not-allowed' } as const
const TOO_MANY = {
  status: 'refused',
  code: 'invalid',
  message: `one person can own ${DASHBOARDS_PER_OWNER} dashboards; delete one first`,
} as const
/** Enough to fix the document; a broken one can raise thousands. */
const MAX_ISSUES = 5

function parseContent(raw: unknown): Parsed {
  const parsed = DashboardContentSchema.safeParse(raw)
  if (parsed.success) return { ok: true, content: parsed.data }
  const message = parsed.error.issues
    .slice(0, MAX_ISSUES)
    .map((issue) => {
      const at = issue.path.map(String).join('.')
      return at === '' ? issue.message : `${at}: ${issue.message}`
    })
    .join('; ')
  return { ok: false, refused: { status: 'refused', code: 'invalid', message } }
}

/** An automatic widget this hub cannot work out is not written here, but one that is there stays. */
function unreadableIn(
  stored: DashboardContent | null,
  next: DashboardContent,
): Extract<DashboardRefused, { code: 'invalid' }> | null {
  const problems = unreadableAutoWidgets(stored, next)
  if (problems.length === 0) return null
  const message = problems.slice(0, MAX_ISSUES).join('; ')
  return { status: 'refused', code: 'invalid', message }
}

function toDashboard(row: DashboardBody, access: DashboardAccess): Dashboard {
  const { id, ownerUserId, revision, updatedAt, updatedBy, content } = row
  return { id, ownerUserId, access, revision, updatedAt, updatedBy, content }
}

const notReady = (what: string): Error =>
  userError('system.dashboards-not-ready', undefined, `${what} Try again in a moment.`)

export class DashboardsService implements IDashboardsProvider {
  /** What `authorize` will derive access from. */
  readonly index: DashboardIndex = new DashboardIndex()
  private readonly now: () => number
  private readonly newId: () => string
  private tail: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: DashboardsDeps) {
    this.now = deps.now ?? Date.now
    // 96 random bits as 24 of a-z and 0-9: a legal id, with no dot in a page path.
    this.newId = deps.newId ?? ((): string => randomBytes(12).toString('hex'))
  }

  // ── the cap ───────────────────────────────────────────────────────

  list: IDashboardsProvider['list'] = async ({ caller }) => {
    const index = await this.whole()
    return index
      .headings()
      .flatMap((heading): DashboardSummary[] => {
        const access = caller.isAdmin ? 'owner' : index.accessOf(caller.userId, heading.id)
        return access === null ? [] : [{ ...heading, access }]
      })
      .toSorted((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
  }

  get: IDashboardsProvider['get'] = async ({ caller, id }) => {
    const open = await this.open(caller, id)
    return open === null
      ? NOT_FOUND
      : { status: 'ok', dashboard: toDashboard(open.row.data, open.access) }
  }

  create: IDashboardsProvider['create'] = ({ caller, content }) =>
    this.serialised(async () => {
      const parsed = parseContent(content)
      if (!parsed.ok) return this.refuse(caller, null, parsed.refused)
      const unreadable = unreadableIn(null, parsed.content)
      if (unreadable !== null) return this.refuse(caller, null, unreadable)
      const person = await this.personOf(caller)
      if (person === null) return this.refuse(caller, null, NOT_ALLOWED)
      if (await this.ownsTooMany(person)) return this.refuse(caller, null, TOO_MANY)
      const refused =
        this.judgeAuto(person, null, parsed.content) ??
        this.judgeDevices(person, null, parsed.content, true) ??
        (await this.judgeReadings(null, parsed.content))
      if (refused !== null) return this.refuse(caller, null, refused)
      return { status: 'saved', dashboard: await this.insert(person.userId, parsed.content) }
    })

  update: IDashboardsProvider['update'] = ({ caller, id, baseRevision, content }) =>
    this.serialised(async () => {
      const open = await this.open(caller, id)
      if (open === null) return NOT_FOUND
      const { row, access } = open
      if (access === 'view') return this.refuse(caller, id, NOT_ALLOWED)
      if (baseRevision !== row.data.revision) {
        return { status: 'conflict', current: toDashboard(row.data, access) }
      }
      const parsed = parseContent(content)
      if (!parsed.ok) return this.refuse(caller, id, parsed.refused)
      const { content: stored, ownerUserId } = row.data
      const unreadable = unreadableIn(stored, parsed.content)
      if (unreadable !== null) return this.refuse(caller, id, unreadable)
      const person = await this.personOf(caller)
      const refused =
        this.judgeAuto(person, stored, parsed.content) ??
        this.judgeDevices(person, stored, parsed.content, ownerUserId === caller.userId) ??
        (await this.judgeReadings(stored, parsed.content))
      if (refused !== null) return this.refuse(caller, id, refused)
      const next = this.nextRevision(row.data, parsed.content, caller.userId)
      await this.write(next, row.rev)
      return { status: 'saved', dashboard: toDashboard(next, access) }
    })

  duplicate: IDashboardsProvider['duplicate'] = ({ caller, id, title }) =>
    this.serialised(async () => {
      const open = await this.open(caller, id)
      const person = open === null ? null : await this.personOf(caller)
      if (open === null || person === null) return NOT_FOUND
      const titled = parseContent({ ...open.row.data.content, title })
      if (!titled.ok) return this.refuse(caller, id, titled.refused)
      if (await this.ownsTooMany(person)) return this.refuse(caller, id, TOO_MANY)
      const { content } = titled
      const named = new Set([...devicesOfDashboard(content).keys(), ...devicesOnlyRead(content)])
      const { hidden } = this.judge(person, [...named])
      const copy = dropDevices(content, hidden)
      return { status: 'saved', dashboard: await this.insert(person.userId, copy) }
    })

  delete: IDashboardsProvider['delete'] = ({ caller, id }) =>
    this.serialised(async () => {
      const open = await this.open(caller, id)
      if (open === null) return NOT_FOUND
      if (open.access !== 'owner') {
        this.refuse(caller, id, NOT_ALLOWED)
        return NOT_ALLOWED
      }
      await this.remove(open.row.data)
      return { status: 'deleted' }
    })

  countForUser: IDashboardsProvider['countForUser'] = async ({ userId }) => {
    const own = (await this.whole()).ownedBy(userId)
    return { total: own.length, shared: own.filter(({ sharedWith }) => sharedWith > 0).length }
  }

  listPeople: IDashboardsProvider['listPeople'] = async ({ caller, id }) => {
    const open = await this.open(caller, id)
    if (open === null || open.access === 'view') return NOT_FOUND
    const { ownerUserId } = open.row.data
    const sharedWith = levelsOf(await this.deps.shares.grantsFor('dashboard', id)).keys()
    const people = await Promise.all(
      [...new Set([ownerUserId, ...sharedWith])].map(
        async (userId): Promise<readonly DashboardPersonName[]> => {
          const account = await this.deps.nameOf(userId)
          if (account === null) return []
          const instead = caller.isAdmin ? account.username : null
          const displayName = account.displayName?.trim() || instead
          return [{ userId, displayName, isOwner: userId === ownerUserId }]
        },
      ),
    )
    return { status: 'ok', people: people.flat() }
  }

  judgeConditions: IDashboardsProvider['judgeConditions'] = async ({ caller, conditions }) => {
    const person = await this.personOf(caller)
    const reach = person === null ? null : (this.deps.reachOf()?.(person) ?? null)
    const reads = this.deps.conditionReads()
    if (reach === null || reads === null) {
      this.deps.logger.debug('visibility conditions cannot be judged yet: every widget is shown', {
        meta: { userId: caller.userId, conditions: conditions.length },
      })
      return conditions.map(({ widgetId }) => ({ widgetId, verdict: 'unknown' }))
    }
    return judgeConditions({
      conditions,
      sight: reach.sight,
      reads,
      now: this.now,
      logger: this.deps.logger,
    })
  }

  // ── around it ─────────────────────────────────────────────────────

  /** The owner the sharing store asks for; `null` = no such dashboard. */
  async ownerOf(id: string): Promise<string | null> {
    return (await this.deps.rows.get(id))?.data.ownerUserId ?? null
  }

  /** Run a write of this dashboard's grants in line with the other writes, then re-read it. */
  grantWrite<T>(id: string, write: () => Promise<T>): Promise<T> {
    return this.serialised(async () => {
      const before = await this.granteesOf(id)
      let written: T
      try {
        written = await write()
      } finally {
        await this.reindex(id)
      }
      await this.announceGrants(id, before)
      return written
    })
  }

  /** The share is stored by now: a hint that cannot be sent never makes it look failed. */
  private async announceGrants(id: string, before: readonly string[]): Promise<void> {
    try {
      const row = await this.deps.rows.get(id)
      if (row !== null) this.announce(row.data, [...before, ...(await this.granteesOf(id))])
    } catch (error: unknown) {
      this.deps.logger.warn('a share was stored, but nobody is told to read the dashboard again', {
        meta: { dashboardId: id, error: errMsg(error) },
      })
    }
  }

  /** (Re)build the index from the store. A read that fails leaves it unloaded: every answer is no. */
  load(): Promise<void> {
    return this.serialised(() => this.loadIndex())
  }

  /** A deleted user's dashboards go, with their grants. Returns how many. */
  wipeUser(userId: string): Promise<number> {
    return this.serialised(async () => {
      const own = await this.deps.rows.all({ ownerUserId: userId })
      for (const { data } of own) await this.remove(data)
      return own.length
    })
  }

  /**
   * Boot: dashboards whose owner is gone, and grants of a dashboard that is gone, are what a delete
   * that failed half way left behind. Returns how many of each went.
   *
   * One read never destroys anything (D49): an owner must be missing from two reads of the users,
   * and a dashboard from two reads of the dashboards. A hub always has a user, so a read that
   * answers none says nothing, and nothing goes.
   */
  sweepOrphans(
    liveUserIds: LiveUserIds,
  ): Promise<{ readonly dashboards: number; readonly grants: number }> {
    return this.serialised(async () => {
      const live = await liveUserIds()
      if (live.size === 0) return { dashboards: 0, grants: 0 }
      const rows = await this.deps.rows.all()
      const suspects = rows.filter(({ data }) => !live.has(data.ownerUserId))
      const again = suspects.length === 0 ? live : await liveUserIds()
      const orphans =
        again.size === 0 ? [] : suspects.filter(({ data }) => !again.has(data.ownerUserId))
      for (const { data } of orphans) await this.remove(data)
      const known = new Set(rows.map(({ data }) => data.id))
      const dangling = new Set(
        (await this.deps.shares.grantsOfKind('dashboard'))
          .map((grant) => grant.resource.id)
          .filter((id) => !known.has(id)),
      )
      let grants = 0
      for (const id of dangling) {
        if ((await this.deps.rows.get(id)) !== null) continue
        grants += await this.deps.shares.wipeResource({ kind: 'dashboard', id })
      }
      return { dashboards: orphans.length, grants }
    })
  }

  /** Take a removed device out of every dashboard. Idempotent. */
  removeDevice(deviceId: number): Promise<number> {
    return this.serialised(async () => {
      const naming = (await this.wholeInLine()).naming(deviceId)
      for (const { id } of naming) {
        const row = await this.deps.rows.get(id)
        if (row === null) continue
        const { rev, data } = row
        const content = dropDevices(data.content, new Set([deviceId]))
        await this.write(this.nextRevision(data, content, data.updatedBy), rev)
      }
      if (naming.length > 0) {
        this.deps.logger.info('removed device taken out of dashboards', {
          tags: { deviceId },
          meta: { dashboards: naming.map(({ id }) => id) },
        })
      }
      return naming.length
    })
  }

  /** The dashboards that name a device. */
  async naming(deviceId: number): Promise<readonly DashboardHeading[]> {
    return (await this.whole()).naming(deviceId)
  }

  /** How many dashboards name each device. */
  async deviceCounts(): Promise<ReadonlyMap<number, number>> {
    return (await this.whole()).deviceCounts()
  }

  // ── the rules ─────────────────────────────────────────────────────

  private async open(
    caller: Caller,
    id: string,
  ): Promise<{ readonly row: StoredDashboard; readonly access: DashboardAccess } | null> {
    const row = await this.deps.rows.get(id)
    if (row === null) return null
    if (caller.isAdmin || row.data.ownerUserId === caller.userId) return { row, access: 'owner' }
    const grant = await this.deps.shares.grantOf({ kind: 'dashboard', id }, caller.userId)
    return grant?.level === undefined ? null : { row, access: grant.level }
  }

  /** The person as stored NOW. A caller that is not an administrator is never judged as one. */
  private async personOf(caller: Caller): Promise<DashboardPerson | null> {
    const person = await this.deps.person(caller.userId)
    return person === null ? null : { ...person, isAdmin: person.isAdmin && caller.isAdmin }
  }

  private reachOf(person: DashboardPerson): PersonDeviceReach {
    const reachOf = this.deps.reachOf()
    if (reachOf === null) throw notReady('Device access cannot be checked yet.')
    return reachOf(person)
  }

  /** What this person sees of the devices. Throws while the hub does not know one of them. */
  private judge(
    person: DashboardPerson,
    deviceIds: readonly number[],
  ): { readonly hidden: ReadonlySet<number> } {
    if (deviceIds.length === 0) return { hidden: new Set() }
    const sight = sightOf(deviceIds, this.reachOf(person))
    if (sight === null) throw notReady('The hub does not know one of these devices yet.')
    return sight
  }

  private async ownsTooMany({ userId }: DashboardPerson): Promise<boolean> {
    return (await this.deps.rows.countOwnedBy(userId)) >= DASHBOARDS_PER_OWNER
  }

  /** A rule and a computed value are written by administrators; what is stored already may stay. */
  private judgeAuto(
    person: DashboardPerson | null,
    stored: DashboardContent | null,
    next: DashboardContent,
  ): DashboardRefused | null {
    if (person?.isAdmin === true) return null
    const widgetIds = [...newAutoWidgets(stored, next)]
    return widgetIds.length === 0 ? null : { status: 'refused', code: 'admin-only', widgetIds }
  }

  private judgeDevices(
    person: DashboardPerson | null,
    stored: DashboardContent | null,
    next: DashboardContent,
    isOwner: boolean,
  ): DashboardRefused | null {
    const known = namedBy(stored)
    const rises = risesBetween(known.uses, devicesOfDashboard(next))
    // Another field of a device that is read already asks for the sight of it too: what is refused
    // after this check would tell whether the device offers the field.
    const asked = [
      ...new Set([
        ...[...devicesOnlyRead(next)].filter((id) => !known.onlyRead.has(id)),
        ...newReadings(stored, next).map(({ deviceId }) => deviceId),
      ]),
    ]
    if (rises.length === 0 && asked.length === 0) return null
    if (person === null) return NOT_ALLOWED
    const { hidden } = this.judge(person, [
      ...new Set([...rises.map((rise) => rise.deviceId), ...asked]),
    ])
    // Reading a device needs the sight of it, for the owner and for everybody else.
    const unseen = asked.filter((id) => hidden.has(id))
    return (
      refusalOf(rises, hidden, this.reachOf(person), isOwner) ??
      (unseen.length === 0
        ? null
        : { status: 'refused', code: 'device-not-visible', deviceIds: unseen })
    )
  }

  /**
   * A condition and a computed value may name only what the device offers. After the devices, so that
   * nobody learns it of one they do not see; in the same words whether the field exists or not.
   */
  private async judgeReadings(
    stored: DashboardContent | null,
    next: DashboardContent,
  ): Promise<DashboardRefused | null> {
    const added = newReadings(stored, next)
    if (added.length === 0) return null
    const reads = this.deps.conditionReads()
    if (reads === null) throw notReady('The hub cannot say yet what these devices offer.')
    const deviceIds = [...new Set(added.map(({ deviceId }) => deviceId))]
    const offered = new Map(
      await Promise.all(deviceIds.map((deviceId) => this.offeredBy(deviceId, reads))),
    )
    const wrong = added.filter(
      ({ deviceId, cap, path }) => offered.get(deviceId)?.has(offeredKey(cap, path)) !== true,
    )
    if (wrong.length === 0) return null
    const messages = wrong.map(
      ({ widgetId, deviceId }) =>
        `widget "${widgetId}" reads something device ${deviceId} does not offer`,
    )
    return {
      status: 'refused',
      code: 'invalid',
      message: [...new Set(messages)].slice(0, MAX_ISSUES).join('; '),
    }
  }

  private async offeredBy(
    deviceId: number,
    reads: ConditionReads,
  ): Promise<readonly [number, OfferedFields]> {
    try {
      return [deviceId, await reads.offered(deviceId)]
    } catch (error: unknown) {
      this.deps.logger.warn('what a device offers could not be read: the dashboard is not saved', {
        tags: { deviceId },
        meta: { error: errMsg(error) },
      })
      throw notReady('The hub cannot say yet what these devices offer.')
    }
  }

  private refuse<R extends DashboardRefused>(caller: Caller, id: string | null, refused: R): R {
    this.deps.logger.info('dashboard write refused', {
      meta: {
        userId: caller.userId,
        dashboardId: id,
        code: refused.code,
        ...('deviceIds' in refused ? { deviceIds: refused.deviceIds } : {}),
        ...('widgetIds' in refused ? { widgetIds: refused.widgetIds } : {}),
      },
    })
    return refused
  }

  // ── the writes ────────────────────────────────────────────────────

  private nextRevision(row: DashboardBody, content: DashboardContent, by: string): DashboardBody {
    return {
      ...row,
      content,
      revision: row.revision + 1,
      updatedAt: this.now(),
      updatedBy: by,
    }
  }

  private async insert(ownerUserId: string, content: DashboardContent): Promise<Dashboard> {
    const row: DashboardBody = {
      id: this.newId(),
      ownerUserId,
      revision: 1,
      updatedAt: this.now(),
      updatedBy: ownerUserId,
      content,
    }
    await this.write(row, 0)
    return toDashboard(row, 'owner')
  }

  private async write(row: DashboardBody, ifRev: number): Promise<void> {
    try {
      await this.deps.rows.put(row, ifRev)
    } finally {
      await this.reindex(row.id)
    }
    this.announce(row, await this.granteesOf(row.id))
  }

  /** The dashboard first: a grant left behind opens nothing and the boot sweep takes it. */
  private async remove(row: DashboardBody): Promise<void> {
    const before = await this.granteesOf(row.id)
    try {
      await this.deps.rows.delete(row.id)
      await this.deps.shares.wipeResource({ kind: 'dashboard', id: row.id })
    } finally {
      await this.reindex(row.id)
    }
    this.announce(row, before)
  }

  private announce({ id, revision, ownerUserId }: DashboardBody, others: readonly string[]): void {
    this.deps.changed({ id, revision, people: new Set([ownerUserId, ...others]) })
  }

  /** Only a hint is addressed with it, so a read that fails costs that hint, never the write. */
  private async granteesOf(id: string): Promise<readonly string[]> {
    try {
      return (await this.deps.shares.grantsFor('dashboard', id)).map((grant) => grant.userId)
    } catch (error: unknown) {
      this.deps.logger.warn('the people of a dashboard could not be read: they miss a hint', {
        meta: { dashboardId: id, error: errMsg(error) },
      })
      return []
    }
  }

  // ── the index ─────────────────────────────────────────────────────

  /** The index with every dashboard in it. Throws rather than let "not read" pass for "none". */
  private whole(): Promise<DashboardIndex> {
    return this.index.whole
      ? Promise.resolve(this.index)
      : this.serialised(() => this.wholeInLine())
  }

  /** The same, for work that already holds the queue. */
  private async wholeInLine(): Promise<DashboardIndex> {
    if (!this.index.loaded) await this.loadIndex()
    for (const id of this.index.unread) await this.reindex(id)
    if (!this.index.whole) throw notReady('The dashboards cannot be read yet.')
    return this.index
  }

  private async loadIndex(): Promise<void> {
    try {
      this.index.load(await this.deps.rows.entries())
    } catch (error: unknown) {
      this.index.clear()
      this.deps.logger.error(
        'dashboards could not be indexed: they open no device until they are',
        {
          meta: { error: errMsg(error) },
        },
      )
    }
  }

  private async reindex(id: string): Promise<void> {
    // A load that failed is repeated by the next write.
    if (!this.index.loaded) return this.loadIndex()
    try {
      this.index.set(id, await this.deps.rows.entry(id))
    } catch (error: unknown) {
      this.index.lose(id)
      this.deps.logger.error('a dashboard could not be read again: it opens no device', {
        meta: { dashboardId: id, error: errMsg(error) },
      })
    }
  }

  private serialised<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work, work)
    this.tail = run.catch(() => undefined)
    return run
  }
}
