/**
 * use-own-hub — what this app asks the hub about the person's own accounts (planning#1699). The only source that does,
 * and the only one a key goes through: always in a mutation, never in a read, whose input may be written down.
 */
import { useCapClient } from '@dominevo/viewer-kit'
import { useMemo } from 'react'
import { field, textOf } from '../home-looks.js'
import {
  type KeyTest,
  type OwnAccounts,
  type OwnSaved,
  readKeyTest,
  readOwnAccounts,
  readRefusal,
} from './own-accounts.js'

const CAP = 'aiAssist'
const DEADLINE_MS = 3_000

export type OwnHeard =
  | { readonly kind: 'read'; readonly own: OwnAccounts }
  /** This hub has no such thing. */
  | { readonly kind: 'absent' }
  /** It was not heard: nothing is known, and least of all that there is no account. */
  | { readonly kind: 'unheard' }

export interface NewAccount {
  readonly service: string
  readonly key: string
  readonly models: readonly string[]
}

export interface OwnHub {
  readonly read: () => Promise<OwnHeard>
  /** Tries a key without keeping it. */
  readonly test: (service: string, key: string) => Promise<KeyTest>
  readonly add: (account: NewAccount) => Promise<OwnSaved>
  readonly changeKey: (accountId: string, key: string) => Promise<OwnSaved>
  readonly setModels: (accountId: string, models: readonly string[]) => Promise<OwnSaved>
  readonly setUsesYourData: (accountId: string, usesYourData: boolean) => Promise<OwnSaved>
  /** Asks the service again whether it answers. */
  readonly retry: (accountId: string) => Promise<OwnSaved>
  readonly remove: (accountId: string) => Promise<OwnSaved>
  /** Whether their accounts come before the models of the house. */
  readonly setFirst: (ownFirst: boolean) => Promise<OwnSaved>
}

/**
 * The hub says that it knows no such call. Its code alone is not enough: a part of the hub that is starting again
 * answers with the same one.
 */
function isNoSuchCall(error: unknown): boolean {
  const said = textOf(field(error, 'message')) ?? ''
  return field(field(error, 'data'), 'code') === 'NOT_FOUND' && /^No procedure found\b/.test(said)
}

export function useOwnHub(): OwnHub {
  const hub = useCapClient()
  return useMemo(() => {
    const save = async (asked: Promise<unknown>, done: string): Promise<OwnSaved> => {
      try {
        const said = await asked
        return field(said, 'status') === done ? 'saved' : readRefusal(said)
      } catch {
        // What went wrong is not looked at: it may carry what was sent.
        return 'unheard'
      }
    }
    return {
      read: async () => {
        try {
          const said = await hub.query(CAP, 'getOwnAccounts', {}, { deadlineMs: DEADLINE_MS })
          if (said === null) return { kind: 'absent' }
          const own = readOwnAccounts(said)
          return own === null ? { kind: 'unheard' } : { kind: 'read', own }
        } catch (error) {
          return { kind: isNoSuchCall(error) ? 'absent' : 'unheard' }
        }
      },
      test: async (service, key) => {
        try {
          return readKeyTest(await hub.mutate(CAP, 'testOwnKey', { service, key }))
        } catch {
          return { status: 'refused', why: 'unheard' }
        }
      },
      // Nothing is allowed that the person was not asked about: the switch is on the page of the account.
      add: (account) =>
        save(hub.mutate(CAP, 'addOwnAccount', { ...account, usesYourData: false }), 'saved'),
      changeKey: (accountId, key) =>
        save(hub.mutate(CAP, 'changeOwnKey', { accountId, key }), 'saved'),
      setModels: (accountId, models) =>
        save(hub.mutate(CAP, 'updateOwnAccount', { accountId, models }), 'saved'),
      setUsesYourData: (accountId, usesYourData) =>
        save(hub.mutate(CAP, 'updateOwnAccount', { accountId, usesYourData }), 'saved'),
      retry: (accountId) => save(hub.mutate(CAP, 'retryOwnAccount', { accountId }), 'asked'),
      remove: (accountId) => save(hub.mutate(CAP, 'removeOwnAccount', { accountId }), 'removed'),
      setFirst: async (ownFirst) => {
        try {
          await hub.mutate(CAP, 'setOwnFirst', { ownFirst })
          return 'saved'
        } catch {
          return 'unheard'
        }
      },
    }
  }, [hub])
}
