import { useMemo } from 'react'
import * as ViewerKit from '@dominevo/viewer-kit'
import { translatorFor, type Translate } from './i18n/index.js'

const { useKitLanguage } = ViewerKit

/** The media app's translator, in the viewer's resolved language; re-renders when it changes. */
export function useMediaT(): Translate {
  const { resolved } = useKitLanguage()
  return useMemo(() => translatorFor(resolved), [resolved])
}
