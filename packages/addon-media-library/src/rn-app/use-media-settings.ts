/**
 * use-media-settings — the library's settings as the hub serves them to an administrator, for what the
 * rows say, and the one write the app makes by itself: the list of the metadata sources. Every other
 * field is drawn, and saved, by the kit's settings form.
 */
import { useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useIsFocused } from '@react-navigation/native'
import { useCapClient } from '@dominevo/viewer-kit'
import {
  parseSettingsValues,
  type ProviderRow,
  type SettingsValues,
} from './media-settings-model.js'
import { MEDIA_KEY } from './use-media.js'

const SETTINGS_KEY = [...MEDIA_KEY, 'settings'] as const
const TARGET = { addonId: 'media-library', cap: 'media-library', scope: 'cluster' } as const

export function useMediaSettings(): UseQueryResult<SettingsValues> {
  const client = useCapClient()
  const query = useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: async () => {
      const values = parseSettingsValues(
        await client.query('addonSettings', 'getScopedSettings', TARGET),
      )
      if (values === null) throw new Error('unreadable settings')
      return values
    },
  })
  // A page above this one saves through the kit's form: read again when this one is back.
  const focused = useIsFocused()
  const wasFocused = useRef(focused)
  const { refetch } = query
  useEffect(() => {
    if (focused && !wasFocused.current) void refetch()
    wasFocused.current = focused
  }, [focused, refetch])
  return query
}

/** Replaces the stored list; a key left as it was served is kept by the hub. */
export function useSaveProviders(): {
  readonly save: (rows: readonly ProviderRow[]) => Promise<void>
  readonly saving: boolean
} {
  const client = useCapClient()
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: async (rows: readonly ProviderRow[]) => {
      await client.mutate('addonSettings', 'updateScopedSettings', {
        ...TARGET,
        patch: { metadataProviders: rows },
      })
    },
    // awaited: the draft is dropped only once the saved list has been read back
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SETTINGS_KEY }),
  })
  return { save: mutation.mutateAsync, saving: mutation.isPending }
}
