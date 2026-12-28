/**
 * The accounts behind the providers (planning#1665): what an administrator said of each one, and how
 * its quota stands. A provider is an account (its type, its key), so profiles that use the same one
 * share its count. Only what goes online is an account's: a machine of the house has no quota and
 * uses nothing of what it is sent, unless it only forwards a model of a service online.
 */
import type { AccountQuota, AccountQuotaState, LlmProfile } from '@dominevo/types'
import type { AccountState, AccountStates } from './assist/served.js'
import { hasAccountOnline, reachOfProfile } from './assist/reach.js'
import type { LlmClient } from './client/llm-client.js'
import type { ModelMeter } from './client/metered-model.js'
import type { ProfileStore } from './profile-store.js'
import type { AccountTerms, ProviderRecord, ProviderStore } from './provider-store.js'
import { hasDeclaredLimit, type QuotaBook } from './quota/quota-book.js'

const NO_TERMS: AccountTerms = { usesYourData: null, quota: null }
const AT_HOME: AccountState = {
  usesYourData: false,
  resting: false,
  restingUntil: null,
  quotaMissing: false,
}

/** An account for its free quota only is taken to use the data until an administrator says not. */
export function mayUseYourData({ usesYourData, quota }: AccountTerms): boolean {
  return usesYourData ?? quota?.freeOnly === true
}

/** What an administrator is shown of one provider. `quotaState: null` = no count, or none that can be read now. */
export interface ProviderAccount {
  readonly online: boolean
  readonly usesYourData: boolean
  readonly quota: AccountQuota | null
  readonly quotaState: AccountQuotaState | null
}

export interface ProviderAccountsDeps {
  readonly providers: Pick<ProviderStore, 'termsOf'>
  readonly profiles: Pick<ProfileStore, 'modelsOf'>
  readonly book: QuotaBook
}

export class ProviderAccounts implements AccountStates {
  constructor(private readonly deps: ProviderAccountsDeps) {}

  async of(profile: LlmProfile): Promise<AccountState> {
    if (reachOfProfile(profile) !== 'hub-cloud') return AT_HOME
    const { id, terms } = await this.termsFor(profile)
    const usesYourData = mayUseYourData(terms)
    if (id === null) return { ...AT_HOME, usesYourData }
    const state = await this.deps.book.stateOf(id, terms.quota, profile.model)
    return {
      usesYourData,
      resting: state.resting,
      restingUntil: state.restingUntil,
      quotaMissing: !hasDeclaredLimit(terms.quota, profile.model),
    }
  }

  async quotaMissing(profile: LlmProfile): Promise<boolean> {
    if (reachOfProfile(profile) !== 'hub-cloud') return false
    return !hasDeclaredLimit((await this.termsFor(profile)).terms.quota, profile.model)
  }

  /** For the administrator's list. A count that cannot be read is told as unknown, never as zero. */
  async shown(provider: ProviderRecord): Promise<ProviderAccount> {
    if (!hasAccountOnline(provider, await this.deps.profiles.modelsOf(provider.id))) {
      return { online: false, usesYourData: false, quota: null, quotaState: null }
    }
    const quotaState = await this.deps.book
      .stateOf(provider.id, provider.terms.quota, null)
      .catch(() => null)
    return {
      online: true,
      usesYourData: mayUseYourData(provider.terms),
      quota: provider.terms.quota,
      quotaState,
    }
  }

  forget(providerId: string): Promise<void> {
    return this.deps.book.forget(providerId)
  }

  private meterOf(profile: LlmProfile): ModelMeter | null {
    if (reachOfProfile(profile) !== 'hub-cloud') return null
    return {
      begin: async (atMost) => {
        const { id, terms } = await this.termsFor(profile)
        if (id === null) throw new Error('the profile names no provider: nothing to count it by')
        return this.deps.book.begin({
          accountId: id,
          quota: terms.quota,
          scope: profile.model,
          atMost,
        })
      },
    }
  }

  /** `client`, with every call to a service online counted. */
  metered(client: LlmClient): LlmClient {
    const withMeter = <T extends { readonly profile: LlmProfile }>(request: T) => {
      const meter = this.meterOf(request.profile)
      return meter === null ? request : { ...request, meter }
    }
    return {
      supports: (kind) => client.supports(kind),
      generate: (request, timeoutMs) => client.generate(withMeter(request), timeoutMs),
      openStream: (request, opts) => client.openStream(withMeter(request), opts),
    }
  }

  private async termsFor(
    profile: LlmProfile,
  ): Promise<{ readonly id: string | null; readonly terms: AccountTerms }> {
    const id = profile.providerId ?? null
    return {
      id,
      terms: id === null ? NO_TERMS : ((await this.deps.providers.termsOf(id)) ?? NO_TERMS),
    }
  }
}
