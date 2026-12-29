/**
 * The methods of `ai-assist` about people's own accounts (planning#1699). The person is always the
 * caller of the session, never a field of the input, and only one who signed in themselves: to a
 * token, a device or an addon the hub has no such accounts.
 *
 * Seeing which accounts they have and removing one asks only that, not the feature: what a person
 * gave the hub they can take back, also when the assistant is not theirs to use any more.
 */
import type { CapCaller, IAiAssistProvider } from '@dominevo/types'
import type { AssistRunner } from '../assist/run.js'
import { isPersonHere, isSignedInHere } from '../assist/may-use.js'
import type { OwnAccounts } from './own-accounts.js'

export type OwnMethods = Pick<
  IAiAssistProvider,
  | 'getOwnAccounts'
  | 'testOwnKey'
  | 'addOwnAccount'
  | 'changeOwnKey'
  | 'updateOwnAccount'
  | 'retryOwnAccount'
  | 'removeOwnAccount'
  | 'getOwnAccountsOverview'
  | 'setOwnAccountsAllowed'
  | 'removeUser'
>

export interface OwnMethodsDeps {
  readonly accounts: OwnAccounts
  readonly runner: Pick<AssistRunner, 'forgetPerson'>
  /** Everybody the hub knows. Throws when it cannot say. */
  readonly people: () => Promise<readonly { readonly id: string }[]>
}

const NOT_ALLOWED = { status: 'not-allowed' } as const
const GONE = { status: 'gone' } as const

function personOf(caller: CapCaller): string | null {
  return isPersonHere(caller) ? caller.userId : null
}

export function ownMethodsOf({ accounts, runner, people }: OwnMethodsDeps): OwnMethods {
  return {
    getOwnAccounts: async ({ caller }) => {
      const none = { allowed: false, mayUse: false, services: [] }
      if (!isSignedInHere(caller)) return { ...none, accounts: [] }
      const list = await accounts.list(caller.userId)
      return isPersonHere(caller) ? { ...list, mayUse: true } : { ...list, ...none }
    },
    testOwnKey: async ({ service, key, caller }) => {
      const person = personOf(caller)
      return person === null ? NOT_ALLOWED : accounts.test(person, { service, key })
    },
    addOwnAccount: async ({ service, key, models, usesYourData, caller }) => {
      const person = personOf(caller)
      return person === null
        ? NOT_ALLOWED
        : accounts.add(person, { service, key, models, usesYourData })
    },
    changeOwnKey: async ({ accountId, key, caller }) => {
      const person = personOf(caller)
      return person === null ? NOT_ALLOWED : accounts.changeKey(person, { accountId, key })
    },
    updateOwnAccount: async ({ accountId, models, usesYourData, caller }) => {
      const person = personOf(caller)
      return person === null
        ? GONE
        : accounts.update(person, {
            accountId,
            ...(models !== undefined ? { models } : {}),
            ...(usesYourData !== undefined ? { usesYourData } : {}),
          })
    },
    retryOwnAccount: async ({ accountId, caller }) => {
      const person = personOf(caller)
      return person === null ? NOT_ALLOWED : accounts.retry(person, accountId)
    },
    removeOwnAccount: async ({ accountId, caller }) =>
      isSignedInHere(caller) ? accounts.remove(caller.userId, accountId) : { status: 'removed' },
    getOwnAccountsOverview: () => accounts.overview(),
    setOwnAccountsAllowed: ({ allowed }) => accounts.setAllowed(allowed),
    removeUser: async ({ userId }) => {
      // Asked of the list of people, and refused when it cannot be read: nothing here is a way to
      // take the account of somebody who is still there.
      if ((await people()).some(({ id }) => id === userId)) {
        throw new Error('this person still exists: remove them first')
      }
      const removed = await accounts.removePerson(userId)
      runner.forgetPerson(userId)
      return { removed }
    },
  }
}
