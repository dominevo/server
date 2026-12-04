import { useMemo } from 'react'
import { useKitLanguage } from '@dominevo/viewer-kit'
import { translatorFor, type Translate } from './i18n/index.js'

/** The app's translator, in the viewer's resolved language; re-renders when it changes. */
export function useNcT(): Translate {
  const { resolved } = useKitLanguage()
  return useMemo(() => translatorFor(resolved), [resolved])
}

/** The viewer's resolved language tag (`en`, `it`), for the shared dictionaries. */
export function useNcLanguage(): string {
  return useKitLanguage().resolved
}
