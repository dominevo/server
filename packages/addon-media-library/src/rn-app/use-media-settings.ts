/**
 * use-media-settings — the library's settings as the hub serves them to an administrator, for what the
 * rows say, and the one write the app makes by itself: the list of the metadata sources. Every other
 * field is drawn, and saved, by the kit's settings form.
 *
 * The cache key names no hub and no person: the host gives each person a query client of their own and
 * empties it on a hub switch.
 */
import { useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useIsFocused } from '@react-navigation/native'
import { useCapClient, type KitCapClient } from '@dominevo/viewer-kit'
import {
  parseProviderRows,
  parseSettingsValues,
  type ProviderRow,
  type SettingsValues,
} from './media-settings-model.js'
import { MEDIA_KEY } from './use-media.js'

const SETTINGS_KEY = [...MEDIA_KEY, 'settings'] as const
const TARGET = { addonId: 'media-library', cap: 'media-library', scope: 'cluster' } as const

async function readValues(client: KitCapClient): Promise<SettingsValues> {
  const values = parseSettingsValues(
    await client.query('addonSettings', 'getScopedSettings', TARGET),
  )
  if (values === null) throw new Error('unreadable settings')
  return values
}

export interface MediaSettingsRead {
  /** `undefined` while not known: not answered yet, or the last read failed. */
  readonly values: SettingsValues | undefined
  readonly failed: boolean
  readonly retry: () => void
}

export function useMediaSettings(): MediaSettingsRead {
  const client = useCapClient()
  const query = useQuery({ queryKey: SETTINGS_KEY, queryFn: () => readValues(client) })
  // A page above this one saves through the kit's form: read again when this one is back.
  const focused = useIsFocused()
  const wasFocused = useRef(focused)
  const { refetch } = query
  useEffect(() => {
    if (focused && !wasFocused.current) void refetch()
    wasFocused.current = focused
  }, [focused, refetch])
  return {
    // what was read before a read that failed is not what is stored now
    values: query.isError ? undefined : query.data,
    failed: query.isError,
    retry: () => void refetch(),
  }
}

/** The list could not be read right before a save, so nothing was written. */
export class SettingsUnreadError extends Error {}

/** One page's change, as a function of the list as it is stored at the moment of the save. */
export type ProviderChange = (rows: readonly ProviderRow[]) => readonly ProviderRow[]

/** Reads the list again, applies the change to it and writes it; a key left as served is kept. */
export function useSaveProviders(): {
  readonly save: (change: ProviderChange) => Promise<void>
  readonly saving: boolean
} {
  const client = useCapClient()
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: async (change: ProviderChange) => {
      const values = await readValues(client).catch(() => null)
      const rows = values === null ? null : parseProviderRows(values['metadataProviders'])
      if (rows === null) throw new SettingsUnreadError()
      await client.mutate('addonSettings', 'updateScopedSettings', {
        ...TARGET,
        patch: { metadataProviders: change(rows) },
      })
    },
    // awaited: the draft is dropped only once the saved list has been read back, or that has failed
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SETTINGS_KEY }),
  })
  return { save: mutation.mutateAsync, saving: mutation.isPending }
}
