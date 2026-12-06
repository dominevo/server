/**
 * "Interface size" in the signed-in user's ACCOUNT preferences (D894): one row,
 * namespace `admin.interface`, synced to every device signed in as that user.
 *
 * A write is a compare-and-set on the revision it was based on; a conflict
 * re-applies the same change to the row as it now stands, once. A row this
 * client cannot read is never overwritten.
 */
import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSystem } from '../contexts/system-context'
import {
  DEFAULT_INTERFACE_SIZE,
  INTERFACE_PREFERENCES_NAMESPACE,
  readInterfaceSize,
  type InterfaceSize,
} from '../lib/interface-size'

export interface AccountInterfaceSizeState {
  /** `pending` until the row answered; `error` when the read failed (never "the default"). */
  readonly status: 'pending' | 'error' | 'ok'
  readonly value: InterfaceSize
  /** False when the stored row could not be read: writing would destroy it. */
  readonly writable: boolean
  readonly update: (size: InterfaceSize) => Promise<void>
}

const QUERY_KEY = ['preferences', INTERFACE_PREFERENCES_NAMESPACE] as const

interface StoredRow {
  readonly value: unknown
  readonly revision: number
}

export function useAccountInterfaceSize(): AccountInterfaceSizeState {
  const client = useSystem().trpcClient
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async (): Promise<StoredRow | null> => {
      const r = await client.preferences.get.query({
        namespaces: [INTERFACE_PREFERENCES_NAMESPACE],
      })
      const row = r.rows.find((x) => x.namespace === INTERFACE_PREFERENCES_NAMESPACE)
      return row === undefined ? null : { value: row.value, revision: row.revision }
    },
    staleTime: 30_000,
  })
  const row = q.data ?? null
  const parsed = readInterfaceSize(row?.value)

  const update = useCallback(
    async (size: InterfaceSize): Promise<void> => {
      const write = async (base: StoredRow | null, retry: boolean): Promise<void> => {
        if (!readInterfaceSize(base?.value).parsed) {
          throw new Error('interface-size: stored row is not readable')
        }
        const res = await client.preferences.put.mutate({
          namespace: INTERFACE_PREFERENCES_NAMESPACE,
          value: { size },
          baseRevision: base?.revision ?? 0,
        })
        if (res.status === 'saved') {
          qc.setQueryData(QUERY_KEY, { value: res.row.value, revision: res.row.revision })
          return
        }
        const fresh =
          res.current === null ? null : { value: res.current.value, revision: res.current.revision }
        qc.setQueryData(QUERY_KEY, fresh)
        if (!retry) throw new Error('interface-size: the row changed while saving')
        await write(fresh, false)
      }
      await write(row, true)
    },
    [client, qc, row],
  )

  return {
    status: q.status === 'success' ? 'ok' : q.status === 'error' ? 'error' : 'pending',
    value: q.status === 'success' ? parsed.value : DEFAULT_INTERFACE_SIZE,
    writable: q.status === 'success' && parsed.parsed,
    update,
  }
}
