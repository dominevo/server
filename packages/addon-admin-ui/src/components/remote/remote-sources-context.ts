/**
 * The sources the media player being edited declares, offered to the layout
 * editor so a `source_select` key can name ONE of them. Empty outside a device
 * (the Templates page): the key then stays the picker of every source.
 */
import type { RemoteSource } from '@dominevo/types'
import { createContext, useContext } from 'react'

const NO_SOURCES: readonly RemoteSource[] = []

export const RemoteSourcesContext = createContext<readonly RemoteSource[]>(NO_SOURCES)

export function useDeclaredSources(): readonly RemoteSource[] {
  return useContext(RemoteSourcesContext)
}
