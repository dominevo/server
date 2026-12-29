/**
 * The names of a person's account and its models (planning#1699). All derived from the person under
 * the hub's own key: an id of somebody else can be neither guessed nor reused, and says nothing.
 */
import { createHmac } from 'node:crypto'
import type { AiModelRef } from '@dominevo/types'

/** No addon is called this: a list of the house, which names models by addon, can never hold one. */
const OWN_PREFIX = 'own'

const digest = (salt: string, words: readonly string[]): string =>
  createHmac('sha256', salt).update(JSON.stringify(words)).digest('hex').slice(0, 30)

/** One account per person and service, so its id is the pair. */
export function ownAccountIdOf(salt: string, userId: string, service: string): string {
  return `o-${digest(salt, ['own-account', userId, service])}`
}

export function ownModelRefOf(accountId: string, model: string): AiModelRef {
  return `${OWN_PREFIX}:${accountId}/${model}`
}

/** What a person's yes is bound to: the account, whichever of its models answers. */
export function ownDestinationIdOf(salt: string, accountId: string): string {
  return digest(salt, ['own-destination', accountId])
}

export function ownProfileIdOf(accountId: string): string {
  return `${OWN_PREFIX}:${accountId}`
}

/** A profile made for one person's account. No path of the house may run it. */
export function isOwnProfileId(profileId: string): boolean {
  return profileId.startsWith(`${OWN_PREFIX}:`)
}
