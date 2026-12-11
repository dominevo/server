/** Why a library read failed, as a sentence: a rate limit says when it lifts. */
import type { IrLibraryError } from '@dominevo/types'
import { formatLocaleTime } from '@dominevo/ui-library'
import type { TFunction } from 'i18next'
import { retryAtOf } from './ir-library-model'

export function libraryErrorText(t: TFunction, error: IrLibraryError): string {
  const retryAt = retryAtOf(error)
  if (retryAt !== null)
    return t('remote.library.error.rate-limitedAt', { time: formatLocaleTime(retryAt) })
  return t(`remote.library.error.${error.reason}`)
}
