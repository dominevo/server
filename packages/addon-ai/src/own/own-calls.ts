/**
 * The one way a request goes out on a person's own account (planning#1699). Asked for by a run that
 * names its caller; before EVERY call the switch, the owner and the key are read again, and the key
 * exists only for the length of that call, on its way to the service's own address.
 */
import type { IScopedLogger } from '@dominevo/types'
import type { ConnectImpl } from '../client/connect-probe.js'
import { createLlmClient } from '../client/llm-client.js'
import type { PeopleOps, PeopleStreamRequest } from '../provider.js'
import type { OpenStreamOpts, OpenStreamOutcome } from '../stream/model-stream.js'
import { isOwnProfileId } from './own-ids.js'
import type { StoredOwnAccount } from './own-schema.js'
import type { OwnAccountsStore } from './own-store.js'
import type { PersonTurns } from './person-turns.js'
import { type ServiceVerdict, serviceFetch } from './service-answer.js'
import { type OwnService, ownServiceOf } from './services.js'

/** Whose account a model runs on. */
export interface OwnAccountName {
  readonly userId: string
  readonly accountId: string
  /** The service, as its person calls it. */
  readonly name: string
}

export interface OwnCallsDeps {
  readonly store: OwnAccountsStore
  readonly turns: PersonTurns
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly fetchImpl?: typeof fetch
  readonly connectImpl?: ConnectImpl
}

interface Admitted {
  readonly service: OwnService
  readonly key: string
  readonly keyVersion: number
}

const NOT_NOW: OpenStreamOutcome = {
  kind: 'provider-error',
  code: 'auth',
  message: 'this account cannot be used now',
}
/** An account that answers is not written down more often than this. */
const ANSWER_NOTED_EVERY_MS = 60_000

export class OwnCalls {
  constructor(private readonly deps: OwnCallsDeps) {}

  /** The calls of ONE person on ONE account of theirs. There is no other way to get any. */
  for(callerId: string, own: OwnAccountName): PeopleOps {
    return {
      // Nothing but a conversation runs on a person's account.
      run: async () => ({
        ok: false,
        code: 'adapter-error',
        message: 'an account of a person only answers their conversations',
      }),
      cancel: async () => undefined,
      stream: (request, opts) => this.stream(callerId, own, request, opts),
    }
  }

  private async stream(
    callerId: string,
    own: OwnAccountName,
    request: PeopleStreamRequest,
    opts: OpenStreamOpts,
  ): Promise<OpenStreamOutcome> {
    const { model } = request.profile
    const admitted =
      own.userId === callerId && isOwnProfileId(request.profile.id)
        ? await this.admit(callerId, own.accountId, model)
        : null
    if (admitted === null) {
      this.told(null, 'not-admitted', own.accountId)
      return NOT_NOW
    }
    if (opts.signal.aborted) return { kind: 'network', message: 'the call was cancelled' }
    const { service, key, keyVersion } = admitted
    const { now, fetchImpl, connectImpl } = this.deps
    const said: ServiceVerdict[] = []
    const client = createLlmClient({
      fetchImpl: serviceFetch({
        baseUrl: service.baseUrl,
        now,
        refused: (verdict) => said.push(verdict),
        ...(fetchImpl !== undefined ? { fetchImpl } : {}),
      }),
      ...(connectImpl !== undefined ? { connectImpl } : {}),
    })
    const { profile, ...asked } = request
    const outcome = await client.openStream(
      {
        ...asked,
        profile: { ...profile, providerConfig: { baseUrl: service.baseUrl, apiKey: key } },
        retry: { enabled: false, maxAttempts: 1 },
        noRedirect: true,
        signal: opts.signal,
      },
      opts,
    )
    const verdict = said.at(-1)
    if (verdict !== undefined) this.told(service.service, verdict.kind, own.accountId)
    await this.note(
      callerId,
      own.accountId,
      keyVersion,
      outcome.kind === 'open' ? 'answered' : verdict,
    )
    return outcome
  }

  /** Whether this person may use this model of this account NOW; `null` = no. Throws when unread. */
  private async admit(userId: string, accountId: string, model: string): Promise<Admitted | null> {
    const { store } = this.deps
    const row = await store.one(userId, accountId)
    if (row === null || row.data.userId !== userId) return null
    const service = ownServiceOf(row.data.service)
    if (service === null || row.data.state === 'key-refused') return null
    if (!row.data.picked.includes(model)) return null
    const read = await store.keyOf(row)
    // Last, so that nothing is waited for between the switch and the request.
    if (read.kind !== 'key' || !(await store.allowed())) return null
    return { service, key: read.key, keyVersion: row.data.keyVersion }
  }

  /** What the answer said about the account. One that says nothing about it changes nothing. */
  private async note(
    userId: string,
    accountId: string,
    keyVersion: number,
    said: ServiceVerdict | 'answered' | undefined,
  ): Promise<void> {
    if (said === undefined || (said !== 'answered' && said.kind === 'other')) return
    const { store, turns, now, logger } = this.deps
    try {
      await turns.take(userId, async () => {
        const row = await store.one(userId, accountId)
        // Removed since, or it was an older key that was refused.
        if (row === null || row.data.keyVersion !== keyVersion) return
        const change = changeAfter(row.data, said, now())
        if (change !== null) await store.change(row, change)
      })
    } catch (err) {
      logger.warn('own ai account state not written', {
        meta: { accountId, error: err instanceof Error ? err.name : 'unknown' },
      })
    }
  }

  private told(service: string | null, result: string, accountId: string): void {
    this.deps.logger.info('own ai account did not answer', {
      meta: { ...(service !== null ? { service } : {}), result, accountId },
    })
  }
}

function changeAfter(
  { state, lastAnswerAt }: StoredOwnAccount,
  said: Exclude<ServiceVerdict, { kind: 'other' }> | 'answered',
  at: number,
): Partial<StoredOwnAccount> | null {
  if (said === 'answered') {
    if (state === 'works' && lastAnswerAt !== null && at - lastAnswerAt < ANSWER_NOTED_EVERY_MS) {
      return null
    }
    return {
      lastAnswerAt: at,
      ...(state === 'works' ? {} : { state: 'works' as const, since: at, until: null }),
    }
  }
  if (said.kind === 'key') return { state: 'key-refused', since: at, until: null }
  return { state: 'quota-over', since: at, until: said.until }
}
