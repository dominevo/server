/** What the services door answers to an editor. A question that failed is `null`, never "none". */
import type { ServiceItemsAnswer, ServiceValueAnswer, ServiceValueRef } from '@dominevo/types'
import { useSystem } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { currentLocale } from '../../system/source-rules.helpers'
import type { Asked, ServiceCatalogView } from './service-value-model'

const CATALOG_STALE_MS = 60_000
const READING_STALE_MS = 30_000

interface Answered<T> {
  readonly data: T | undefined
  readonly isError: boolean
}

function asked<T>({ data, isError }: Answered<T>): Asked<T> {
  return data ?? (isError ? null : undefined)
}

export function useServiceCatalog(enabled = true): Asked<ServiceCatalogView> {
  const { trpcClient } = useSystem()
  const locale = currentLocale()
  return asked(
    useQuery({
      queryKey: ['services', 'describe', locale],
      queryFn: () => trpcClient.services.describe.query({ locale }),
      staleTime: CATALOG_STALE_MS,
      enabled,
    }),
  )
}

export function useServiceItems(service: string, enabled: boolean): Asked<ServiceItemsAnswer> {
  const { trpcClient } = useSystem()
  const locale = currentLocale()
  return asked(
    useQuery({
      queryKey: ['services', 'items', service, locale],
      queryFn: () => trpcClient.services.listItems.query({ service, locale }),
      staleTime: CATALOG_STALE_MS,
      enabled,
    }),
  )
}

/** The value as it reads now, for the person who is editing. */
export function useServiceReading(
  ref: ServiceValueRef,
  enabled: boolean,
): Asked<ServiceValueAnswer> {
  const { trpcClient } = useSystem()
  return asked(
    useQuery({
      queryKey: ['services', 'read', ref],
      queryFn: async () => {
        const { answers } = await trpcClient.services.read.query({ refs: [ref] })
        const [answer] = answers
        if (answer === undefined) throw new Error('the hub did not answer for this value')
        return answer
      },
      staleTime: READING_STALE_MS,
      enabled,
    }),
  )
}
