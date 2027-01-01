/**
 * What an administrator starts with (planning#1680): the release kinds, on, sent to their own phones
 * with the app. It is written ONCE per person and kind, as a choice they may change like any other, and
 * the mark of it stays when the rule goes: what somebody switched off, deleted, or left on an old phone
 * is never switched on again. It is no fallback at the send: a rule without a phone sends nothing.
 *
 * Looked at every few minutes. What cannot be read is not "no choice" and not "no phone": nothing is
 * written, and the next look asks again.
 */
import {
  DOMINEVO_APP_TARGET_KIND,
  errMsg,
  type IScopedLogger,
  type NotificationTargetRef,
  type RecordKindHandle,
} from '@dominevo/types'
import type { AllTargetsRead } from '../all-targets.js'
import { isAdministrator, type MediaPerson } from '../people.js'
import type { LibraryHealth } from '../../library-health.js'
import { TARGETS_MAX } from '../record-kinds.js'
import { problemsAtSeed } from './problems-content.js'
import type { ReleaseKind, SeedMarkBody } from './record-kinds.js'
import {
  releaseRuleId,
  type ReleaseRuleRef,
  type ReleaseRuleStore,
  ReleaseRuleUnreadableError,
} from './release-store.js'

const LOOK_MS = 5 * 60_000
const READ_PAGE = 200

/** One that is added here is given to every administrator, and touches none of the others. */
const SEEDED_KINDS: readonly ReleaseKind[] = [
  'tomorrow',
  'week',
  'news',
  'announced',
  'dated',
  'unwatched',
  'missing',
  'problems',
]

export interface ReleaseSeederDeps {
  readonly marks: RecordKindHandle<SeedMarkBody>
  readonly store: Pick<ReleaseRuleStore, 'get' | 'seed'>
  /** Everybody and their access NOW. A throw: could not be read. */
  readonly people: () => Promise<readonly MediaPerson[]>
  readonly targets: () => Promise<AllTargetsRead>
  /** The library as it is now. A throw: it cannot be looked at. */
  readonly health: () => Promise<LibraryHealth>
  readonly logger: IScopedLogger
  readonly now: () => number
}

/** The phones of a person that have the app and receive. */
function phonesOf(targets: readonly NotificationTargetRef[], userId: string): readonly string[] {
  return targets
    .filter(
      ({ kind, enabled, ownerUserId }) =>
        kind === DOMINEVO_APP_TARGET_KIND && enabled && ownerUserId === userId,
    )
    .map(({ id }) => id)
    .toSorted()
    .slice(0, TARGETS_MAX)
}

export class ReleaseSeeder {
  private timer: ReturnType<typeof setInterval> | null = null
  private queue: Promise<unknown> = Promise.resolve()
  /** The ids that are settled; `null`: not read yet. */
  private settled: Set<string> | null = null
  /** The phones of the look before, by person. */
  private seen: ReadonlyMap<string, string> = new Map()
  /** Their account may still be listed for a moment. */
  private readonly removed = new Set<string>()
  private failure: string | null = null

  constructor(private readonly deps: ReleaseSeederDeps) {}

  start(): void {
    if (this.timer !== null) return
    this.timer = setInterval(() => void this.look(), LOOK_MS)
    this.timer.unref()
    void this.look()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }

  /** One look at every administrator. Never throws; what failed is asked again at the next one. */
  look(): Promise<void> {
    return this.locked(async () => {
      try {
        await this.lookNow()
        this.failure = null
      } catch (error: unknown) {
        this.warnOnce(errMsg(error))
      }
    })
  }

  /** That person made their choice on this kind: it is never made for them. */
  chosen(ref: ReleaseRuleRef): Promise<void> {
    return this.locked(() => this.settle(ref, 'chosen'))
  }

  /** The person is removed. */
  forget(userId: string): Promise<void> {
    this.removed.add(userId)
    return this.locked(async () => {
      const settled = await this.settledIds()
      for (const kind of SEEDED_KINDS) {
        const id = releaseRuleId({ kind, ownerUserId: userId })
        await this.deps.marks.delete(id)
        settled.delete(id)
      }
    })
  }

  private async lookNow(): Promise<void> {
    const settled = await this.settledIds()
    const administrators = (await this.deps.people()).filter(
      (person) => isAdministrator(person) && !this.removed.has(person.id),
    )
    const owed = new Map<string, readonly ReleaseRuleRef[]>()
    for (const { id: ownerUserId } of administrators) {
      const refs: ReleaseRuleRef[] = []
      for (const kind of SEEDED_KINDS) {
        const ref = { kind, ownerUserId }
        if (!settled.has(releaseRuleId(ref)) && (await this.isOwed(ref))) refs.push(ref)
      }
      if (refs.length > 0) owed.set(ownerUserId, refs)
    }
    if (owed.size === 0) return
    const { targets, unreadPhones } = await this.deps.targets()
    // Whose phones a holder that is down has is not known: nobody is given a part of theirs.
    if (unreadPhones.length > 0) {
      const holders = unreadPhones.map(({ addonId, error }) => `${addonId}: ${error}`)
      throw new Error(`the phones were not all read (${holders.join('; ')})`)
    }
    const before = this.seen
    const now = new Map([...owed.keys()].map((id) => [id, phonesOf(targets, id)]))
    this.seen = new Map([...now].map(([id, phones]) => [id, JSON.stringify(phones)]))
    for (const [userId, refs] of owed) {
      const phones = now.get(userId) ?? []
      // The hub leaves out, without a word, a phone it could not read: two looks have to agree.
      if (phones.length === 0 || before.get(userId) !== JSON.stringify(phones)) continue
      for (const ref of refs) {
        // One look at the library is enough: what is over is taken out by the next good one.
        const given =
          ref.kind === 'problems' ? { problems: problemsAtSeed(await this.deps.health()) } : {}
        // The rule first: a stop in between leaves a rule, which the next look takes for a choice.
        const isGiven = await this.deps.store.seed(ref, phones, given)
        await this.settle(ref, isGiven ? 'given' : 'chosen')
      }
      this.deps.logger.info('release notifications: switched on for an administrator, once', {
        meta: { userId, kinds: refs.map(({ kind }) => kind), phones: phones.length },
      })
    }
  }

  /** Whether nobody chose yet; a rule that is there settles it, one that cannot be read does not. */
  private async isOwed(ref: ReleaseRuleRef): Promise<boolean> {
    try {
      if ((await this.deps.store.get(releaseRuleId(ref))) === null) return true
    } catch (error: unknown) {
      if (error instanceof ReleaseRuleUnreadableError) return false
      throw error
    }
    await this.settle(ref, 'chosen')
    return false
  }

  private async settle(ref: ReleaseRuleRef, how: SeedMarkBody['how']): Promise<void> {
    const id = releaseRuleId(ref)
    const settled = await this.settledIds()
    if (settled.has(id)) return
    await this.deps.marks.put({ id, data: { how, at: this.deps.now() } })
    settled.add(id)
  }

  private async settledIds(): Promise<Set<string>> {
    if (this.settled !== null) return this.settled
    const ids = new Set<string>()
    let cursor: string | undefined
    do {
      const page = await this.deps.marks.query({
        order: 'id',
        limit: READ_PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const { id } of page.records) ids.add(id)
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    this.settled = ids
    return ids
  }

  private warnOnce(failure: string): void {
    if (failure !== this.failure) {
      this.deps.logger.warn(
        'release notifications: whether an administrator has them yet is not known; asked again',
        { meta: { error: failure } },
      )
    }
    this.failure = failure
  }

  private locked<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work)
    this.queue = run.catch(() => undefined)
    return run
  }
}
