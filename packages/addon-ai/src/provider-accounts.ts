/**
 * The accounts behind the providers (planning#1665): what an administrator said of each one. Only a
 * service online is an account: a machine of the house uses nothing of what it is sent.
 */
import type { LlmProfile } from '@dominevo/types'
import { isOnlineProvider, reachOfProfile } from './assist/reach.js'
import type { AccountState, AccountStates } from './assist/served.js'
import type { AccountTerms, ProviderRecord, ProviderStore } from './provider-store.js'

const AT_HOME: AccountState = { usesYourData: false, resting: false, restingUntil: null }

export function mayUseYourData({ usesYourData }: AccountTerms): boolean {
  return usesYourData === true
}

/** What an administrator is shown of one provider. */
export interface ProviderAccount {
  readonly online: boolean
  readonly usesYourData: boolean
}

export function shownAccount(provider: ProviderRecord): ProviderAccount {
  const online = isOnlineProvider(provider)
  return { online, usesYourData: online && mayUseYourData(provider.terms) }
}

export class ProviderAccounts implements AccountStates {
  constructor(private readonly providers: Pick<ProviderStore, 'termsOf'>) {}

  async of(profile: LlmProfile): Promise<AccountState> {
    const id = profile.providerId ?? null
    if (id === null || reachOfProfile(profile) !== 'hub-cloud') return AT_HOME
    const terms = await this.providers.termsOf(id)
    return { ...AT_HOME, usesYourData: terms !== null && mayUseYourData(terms) }
  }
}
