/** The accounts behind the providers: real ones over a world's records, or none that counts. */
import type { RecordsAccess } from '@dominevo/types'
import { isOnlineProvider } from '../../assist/reach.js'
import type { LlmProviderDeps } from '../../provider.js'
import { ProfileStore } from '../../profile-store.js'
import { ProviderAccounts } from '../../provider-accounts.js'
import type { ProviderStore } from '../../provider-store.js'
import { QuotaBook } from '../../quota/quota-book.js'
import { aiRecordKinds } from '../../record-kinds.js'
import { createTestLogger } from './logger.js'

export function accountsOver(
  records: Pick<RecordsAccess, 'kind'>,
  providers: Pick<ProviderStore, 'termsOf'>,
  now: () => number = Date.now,
): ProviderAccounts {
  const { logger } = createTestLogger()
  const kind = records.kind(aiRecordKinds['account-quotas'])
  const book = new QuotaBook({ kind, logger, now })
  return new ProviderAccounts({ providers, profiles: ProfileStore.of(records, logger), book })
}

/** For a spec that is about something else. */
export const NO_ACCOUNTS: LlmProviderDeps['accounts'] = {
  shown: async (provider) => ({
    online: isOnlineProvider(provider),
    usesYourData: false,
    quota: null,
    quotaState: null,
  }),
  forget: async () => {},
}
