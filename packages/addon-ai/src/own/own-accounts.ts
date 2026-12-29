/**
 * The accounts people link themselves (planning#1699, D1320): add, change, try, remove. Who asks is
 * the session's person, handed in by the provider; every read of a row carries it.
 *
 * A key comes in and goes to the keychain, and to the service it is for. Nothing here returns it,
 * logs it or puts it in an error: a line names the service, one word and the account's id.
 */
import type {
  AiOwnAccounts,
  AiOwnAddInput,
  AiOwnAddResult,
  AiOwnKeyChange,
  AiOwnKeyChangeInput,
  AiOwnKeyInput,
  AiOwnKeyRefusal,
  AiOwnKeyTest,
  AiOwnOverview,
  AiOwnRefusal,
  AiOwnRetryResult,
  AiOwnUpdateInput,
  AiOwnUpdateResult,
  IScopedLogger,
  SecretsAccess,
} from '@dominevo/types'
import type { ChoicesStore } from '../assist/choices-store.js'
import { checkKey, type KeyCheck } from './key-check.js'
import { type KeyTries } from './key-tries.js'
import { ownAccountIdOf, ownDestinationIdOf } from './own-ids.js'
import { foundModelsOf, toldModelsOf } from './own-models.js'
import type { StoredOwnAccount } from './own-schema.js'
import { modelsBehind, toldAccountOf } from './own-standing.js'
import type { OwnAccountsStore, OwnRow } from './own-store.js'
import type { PersonTurns } from './person-turns.js'
import { OWN_SERVICES, type OwnService, ownServiceOf, toldOf } from './services.js'

/** Accounts that must not be used from this moment, also by a run in progress. */
export type OwnStop =
  | { readonly kind: 'everybody' }
  | { readonly kind: 'person'; readonly userId: string }
  | { readonly kind: 'account'; readonly userId: string; readonly accountId: string }

/** What the runs do when an account changes under them. */
export interface OwnWatcher {
  stopped(stop: OwnStop): void
  /** Its person now says the service may use what it is sent: an earlier yes was to something else. */
  markedAsUsing(userId: string, destinationId: string): void
}

export interface OwnAccountsDeps {
  readonly store: OwnAccountsStore
  readonly turns: PersonTurns
  readonly tries: KeyTries
  readonly choices: ChoicesStore
  readonly secrets: Pick<SecretsAccess, 'delete'>
  /** The hub's own key, which every id is derived under. */
  readonly salt: () => Promise<string>
  /** Everybody the hub knows. Throws when it cannot say. */
  readonly people: () => Promise<readonly { readonly id: string; readonly name: string }[]>
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly fetchImpl?: typeof fetch
}

const NOT_ALLOWED = { status: 'not-allowed' } as const
const GONE = { status: 'gone' } as const
const LOCKED = { status: 'locked' } as const

type Tried =
  | { readonly ok: true; readonly check: Exclude<KeyCheck, { kind: 'not-reached' }> }
  | { readonly ok: false; readonly refusal: AiOwnRefusal }

export class OwnAccounts {
  /** People who were removed: a save of theirs that was under way does not land. */
  private readonly removedPeople = new Set<string>()
  private watcher: OwnWatcher | null = null

  constructor(private readonly deps: OwnAccountsDeps) {}

  watchedBy(watcher: OwnWatcher): void {
    this.watcher = watcher
  }

  async list(userId: string): Promise<Omit<AiOwnAccounts, 'mayUse'>> {
    const { store, now } = this.deps
    const [allowed, rows, salt] = await Promise.all([
      store.allowed(),
      store.of(userId),
      this.deps.salt(),
    ])
    return {
      allowed,
      services: allowed ? OWN_SERVICES.map(toldOf) : [],
      accounts: rows.flatMap((row) => toldAccountOf(row, salt, now()) ?? []),
    }
  }

  async test(userId: string, { service: named, key }: AiOwnKeyInput): Promise<AiOwnKeyTest> {
    if (!(await this.deps.store.allowed())) return NOT_ALLOWED
    const service = ownServiceOf(named)
    if (service === null) return GONE
    const salt = await this.deps.salt()
    const accountId = ownAccountIdOf(salt, userId, service.service)
    const tried = await this.try(userId, service, key, null)
    if (!tried.ok) return tried.refusal
    if (tried.check.kind !== 'works') return refusalOf(tried.check)
    const found = foundModelsOf(service, tried.check.models)
    return { status: 'works', models: toldModelsOf(found, accountId, salt) }
  }

  async add(userId: string, input: AiOwnAddInput): Promise<AiOwnAddResult> {
    const { store, turns, now } = this.deps
    if (!(await store.allowed())) return NOT_ALLOWED
    const service = ownServiceOf(input.service)
    if (service === null) return GONE
    if ((await store.with(userId, service.service)) !== null) return { status: 'already-there' }
    const accountId = ownAccountIdOf(await this.deps.salt(), userId, service.service)
    const tried = await this.try(userId, service, input.key, accountId)
    if (!tried.ok) return tried.refusal
    if (tried.check.kind !== 'works') return refusalOf(tried.check)
    const { models } = foundModelsOf(service, tried.check.models)
    const picked = modelsBehind(input.models, models, accountId, await this.deps.salt())
    if (picked === null) return GONE
    return turns.take(userId, async () => {
      // The service took its time: all of it may have changed since.
      if (!(await store.allowed())) return NOT_ALLOWED
      if (this.removedPeople.has(userId)) return GONE
      if ((await store.with(userId, service.service)) !== null) return { status: 'already-there' }
      const at = now()
      const data: StoredOwnAccount = {
        userId,
        service: service.service,
        apiKey: input.key,
        keyVersion: 1,
        usesYourData: input.usesYourData,
        models: [...models],
        picked: [...picked],
        state: 'works',
        since: at,
        until: null,
        lastAnswerAt: null,
        addedAt: at,
      }
      if (!(await this.written(accountId, () => store.add(accountId, data)))) return LOCKED
      this.told('own ai account linked', service.service, 'works', accountId)
      return { status: 'saved', accountId }
    })
  }

  async changeKey(
    userId: string,
    { accountId, key }: AiOwnKeyChangeInput,
  ): Promise<AiOwnKeyChange> {
    const { store, turns } = this.deps
    if (!(await store.allowed())) return NOT_ALLOWED
    const before = await store.one(userId, accountId)
    const service = before === null ? null : ownServiceOf(before.data.service)
    if (service === null) return GONE
    const tried = await this.try(userId, service, key, accountId)
    if (!tried.ok) return tried.refusal
    const { check } = tried
    if (check.kind !== 'works') return refusalOf(check)
    return turns.take(userId, async () => {
      if (!(await store.allowed())) return NOT_ALLOWED
      const row = await store.one(userId, accountId)
      if (row === null) return GONE
      const change: Partial<StoredOwnAccount> = {
        ...this.refreshed(service, row, check),
        apiKey: key,
        keyVersion: row.data.keyVersion + 1,
        state: 'works',
        since: this.deps.now(),
        until: null,
      }
      if (!(await this.written(accountId, () => store.change(row, change)))) return LOCKED
      this.told('own ai account key changed', service.service, 'works', accountId)
      return { status: 'saved' }
    })
  }

  update(userId: string, input: AiOwnUpdateInput): Promise<AiOwnUpdateResult> {
    const { store, turns } = this.deps
    return turns.take(userId, async () => {
      const row = await store.one(userId, input.accountId)
      if (row === null) return GONE
      const salt = await this.deps.salt()
      const picked =
        input.models === undefined
          ? row.data.picked
          : modelsBehind(input.models, row.data.models, row.id, salt)
      if (picked === null) return GONE
      const usesYourData = input.usesYourData ?? row.data.usesYourData
      const saved = await store.change(row, { picked: [...picked], usesYourData })
      if (!saved) throw new Error('the account could not be saved')
      if (usesYourData && !row.data.usesYourData) {
        this.watcher?.markedAsUsing(userId, ownDestinationIdOf(salt, row.id))
      }
      return { status: 'saved' }
    })
  }

  async retry(userId: string, accountId: string): Promise<AiOwnRetryResult> {
    const { store, turns, now } = this.deps
    if (!(await store.allowed())) return NOT_ALLOWED
    const before = await store.one(userId, accountId)
    const service = before === null ? null : ownServiceOf(before.data.service)
    if (before === null || service === null) return GONE
    const read = await store.keyOf(before)
    if (read.kind === 'locked') return LOCKED
    if (read.kind === 'none') return { status: 'key-refused' }
    const tried = await this.try(userId, service, read.key, accountId)
    if (!tried.ok) return tried.refusal
    const { check } = tried
    return turns.take(userId, async () => {
      const row = await store.one(userId, accountId)
      // A key changed meanwhile was tried when it was changed.
      if (row === null) return GONE
      if (row.data.keyVersion === before.data.keyVersion) {
        const change = this.standingAfter(service, row, check, now())
        if (!(await store.change(row, change))) return LOCKED
      }
      const after = await store.one(userId, accountId)
      if (after === null) return GONE
      this.told('own ai account tried again', service.service, after.data.state, accountId)
      return { status: 'asked', state: after.data.state, until: after.data.until }
    })
  }

  /** The key first: whatever fails after it, no key is left. A repeat finishes what was not. */
  remove(userId: string, accountId: string): Promise<{ readonly status: 'removed' }> {
    const { store, turns, secrets, choices } = this.deps
    return turns.take(userId, async () => {
      const row = await store.one(userId, accountId)
      if (row === null) return { status: 'removed' }
      this.watcher?.stopped({ kind: 'account', userId, accountId })
      await secrets.delete([store.keyRefOf(accountId)])
      // From here nobody gets the key: a run that began since the first stop is the last one.
      this.watcher?.stopped({ kind: 'account', userId, accountId })
      const told = toldAccountOf(row, await this.deps.salt(), this.deps.now())
      await choices.forgetModels(userId, new Set((told?.models ?? []).map(({ id }) => id)))
      await store.delete(accountId)
      this.told('own ai account removed', row.data.service, 'removed', accountId)
      return { status: 'removed' }
    })
  }

  /** Everything of a person the hub no longer has. Called again until it ends: a repeat is harmless. */
  removePerson(userId: string): Promise<number> {
    const { store, turns, secrets, choices } = this.deps
    this.removedPeople.add(userId)
    this.watcher?.stopped({ kind: 'person', userId })
    return turns.take(userId, async () => {
      const rows = await store.of(userId)
      await secrets.delete(store.keyRefsOf(userId, rows, await this.deps.salt()))
      // As in `remove`: one that began since the first stop still had a key.
      this.watcher?.stopped({ kind: 'person', userId })
      for (const { id } of rows) await store.delete(id)
      await choices.removePerson(userId)
      return rows.length
    })
  }

  async overview(): Promise<AiOwnOverview> {
    const { store } = this.deps
    const [allowed, owners, people] = await Promise.all([
      store.allowed(),
      store.owners(),
      this.deps.people(),
    ])
    return {
      allowed,
      people: people
        .flatMap(({ id, name }) => {
          const mine = new Set(
            owners.flatMap(({ userId, service }) => (userId === id ? [service] : [])),
          )
          const services = OWN_SERVICES.map(({ service }) => service).filter((s) => mine.has(s))
          return services.length === 0 ? [] : [{ userId: id, name, services }]
        })
        .toSorted((a, b) => a.name.localeCompare(b.name)),
    }
  }

  /** Written before anything is stopped: a run that asks after the stop reads the new word. */
  async setAllowed(allowed: boolean): Promise<void> {
    await this.deps.store.setAllowed(allowed)
    if (!allowed) this.watcher?.stopped({ kind: 'everybody' })
    this.deps.logger.info('own ai accounts switch changed', { meta: { allowed } })
  }

  /** One try of one key, inside the bounds. */
  private async try(
    userId: string,
    service: OwnService,
    key: string,
    accountId: string | null,
  ): Promise<Tried> {
    const { tries, now, fetchImpl } = this.deps
    const turn = tries.begin(userId)
    if (turn.kind === 'wait') {
      this.told('own ai key not tried', service.service, 'too-many', accountId)
      return { ok: false, refusal: { status: 'too-many', retryAfterMs: turn.retryAfterMs } }
    }
    try {
      const check = await checkKey(service, key, {
        now,
        ...(fetchImpl !== undefined ? { fetchImpl } : {}),
      })
      this.told('own ai key tried', service.service, check.kind, accountId)
      return check.kind === 'not-reached'
        ? { ok: false, refusal: { status: 'not-reached' } }
        : { ok: true, check }
    } finally {
      turn.done()
    }
  }

  /** The models as the service lists them now. One that is new is shown, and not ticked. */
  private refreshed(
    service: OwnService,
    { data }: OwnRow,
    { models: listed }: Extract<KeyCheck, { kind: 'works' }>,
  ): Pick<StoredOwnAccount, 'models' | 'picked'> {
    const { models } = foundModelsOf(service, listed, new Set(data.picked))
    const there = new Set(models.map(({ model }) => model))
    return { models: [...models], picked: data.picked.filter((model) => there.has(model)) }
  }

  private standingAfter(
    service: OwnService,
    row: OwnRow,
    check: Exclude<KeyCheck, { kind: 'not-reached' }>,
    at: number,
  ): Partial<StoredOwnAccount> {
    if (check.kind === 'key-refused') return { state: 'key-refused', since: at, until: null }
    if (check.kind === 'quota-over') return { state: 'quota-over', since: at, until: check.until }
    // The list of models is free: it says that the key works, not that there is credit again.
    const state = row.data.state === 'quota-over' ? 'unknown' : 'works'
    const same = state === row.data.state
    return {
      ...this.refreshed(service, row, check),
      state,
      since: same ? row.data.since : at,
      until: null,
    }
  }

  /** What a store or the keychain says of a failed write may quote what was written: it stays here. */
  private async written(accountId: string, write: () => Promise<boolean>): Promise<boolean> {
    try {
      return await write()
    } catch (err) {
      this.deps.logger.warn('own ai account not saved', {
        meta: { accountId, error: err instanceof Error ? err.name : 'unknown' },
      })
      throw new Error('the account could not be saved')
    }
  }

  private told(message: string, service: string, result: string, accountId: string | null): void {
    this.deps.logger.info(message, {
      meta: { service, result, ...(accountId !== null ? { accountId } : {}) },
    })
  }
}

/** For a key that is typed: credit that is used up says nothing against the key, and is said as such. */
function refusalOf({
  kind,
}: Extract<KeyCheck, { kind: 'key-refused' | 'quota-over' }>): AiOwnKeyRefusal {
  return { status: kind }
}
