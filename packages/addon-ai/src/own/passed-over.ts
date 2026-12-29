/**
 * Which accounts of a person did not answer a question of theirs before another model did
 * (planning#1699), for the app to say so. Only Automatic passes anything over.
 */
import type { AiOwnPassedOver } from '@dominevo/types'
import type { Served, ServedModel } from '../assist/served.js'
import type { OwnServedAccount } from './own-models-served.js'

export class PassedOver {
  private accounts: readonly OwnServedAccount[] = []
  private readonly tried = new Set<string>()

  /** The newest reading: an account that was refused during the run has its reason by then. */
  knows({ own }: Served): void {
    this.accounts = own.first ? own.accounts : []
  }

  triedWithout({ own }: Pick<ServedModel, 'own'>): void {
    if (own !== undefined) this.tried.add(own.accountId)
  }

  before({ own }: Pick<ServedModel, 'own'>): AiOwnPassedOver[] {
    const until = this.accounts.findIndex(({ accountId }) => accountId === own?.accountId)
    const earlier = until === -1 ? this.accounts : this.accounts.slice(0, until)
    return earlier.flatMap(({ accountId, name, skipped }) => {
      const reason = skipped ?? (this.tried.has(accountId) ? 'no-answer' : null)
      return reason === null ? [] : [{ name, reason }]
    })
  }
}
