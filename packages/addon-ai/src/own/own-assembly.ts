/** People's own accounts, put together once for the hub (planning#1699). */
import type { IScopedLogger, RecordsAccess, SecretsAccess } from '@dominevo/types'
import type { ChoicesStore } from '../assist/choices-store.js'
import type { AssistRunner } from '../assist/run.js'
import type { ServedDeps } from '../assist/served.js'
import type { ConnectImpl } from '../client/connect-probe.js'
import { KeyTries } from './key-tries.js'
import { OwnAccounts, type OwnAccountsDeps } from './own-accounts.js'
import { OwnCalls } from './own-calls.js'
import { ownServedOf } from './own-models-served.js'
import { type OwnMethods, ownMethodsOf } from './own-provider.js'
import { OwnAccountsStore } from './own-store.js'
import { PersonTurns } from './person-turns.js'

export interface OwnAssemblyDeps {
  readonly records: Pick<RecordsAccess, 'kind' | 'owner'>
  readonly secrets: Pick<SecretsAccess, 'delete'>
  readonly choices: ChoicesStore
  readonly salt: () => Promise<string>
  readonly people: OwnAccountsDeps['people']
  readonly logger: IScopedLogger
  readonly now: () => number
  /** Overridable so a test can stand in for a service. */
  readonly fetchImpl?: typeof fetch
  readonly connectImpl?: ConnectImpl
}

export interface OwnAssembly {
  readonly calls: OwnCalls
  readonly served: NonNullable<ServedDeps['own']>
  /** The methods, once there is a runner whose runs an account change can stop. */
  methodsFor(runner: AssistRunner): OwnMethods
}

export function assembleOwn(deps: OwnAssemblyDeps): OwnAssembly {
  const { logger, now, choices, people } = deps
  const store = OwnAccountsStore.of(deps.records)
  const turns = new PersonTurns()
  const wire = deps.fetchImpl !== undefined ? { fetchImpl: deps.fetchImpl } : {}
  const accounts = new OwnAccounts({
    store,
    turns,
    tries: new KeyTries(now),
    choices,
    secrets: deps.secrets,
    salt: deps.salt,
    people,
    logger,
    now,
    ...wire,
  })
  const ownFirst = async (userId: string): Promise<boolean> => (await choices.read(userId)).ownFirst
  return {
    calls: new OwnCalls({
      store,
      turns,
      logger,
      now,
      ...wire,
      ...(deps.connectImpl !== undefined ? { connectImpl: deps.connectImpl } : {}),
    }),
    served: (userId, salt, limits) => ownServedOf({ store, ownFirst, now }, userId, salt, limits),
    methodsFor: (runner) => {
      accounts.watchedBy({
        stopped: (stop) => runner.stopOwn(stop),
        markedAsUsing: (userId, destinationId) => runner.takeBackHomeConsent(userId, destinationId),
      })
      return ownMethodsOf({ accounts, runner, people })
    },
  }
}
