/**
 * The mark of an AI provider type: the brand (or neutral) glyph the catalog serves. The marks are
 * single-colour, so they sit on the same constant light chip addon icons use and stay legible in
 * both themes.
 */
import { hubPath } from '@dominevo/ui-library'
import { Sparkles } from 'lucide-react'
import { useState } from 'react'
import type { ReactElement } from 'react'

export interface AiProviderIconProps {
  /** The catalog's `iconUrl`; absent or broken draws a neutral glyph. */
  readonly iconUrl: string | undefined
}

export function AiProviderIcon({ iconUrl }: AiProviderIconProps): ReactElement {
  const [broken, setBroken] = useState(false)
  if (iconUrl === undefined || broken) {
    return <Sparkles className="h-5 w-5 shrink-0 text-foreground-muted" aria-hidden />
  }
  return (
    // Decorative: the provider's name is always written beside it.
    <img
      src={hubPath(iconUrl)}
      alt=""
      className="h-5 w-5 shrink-0 rounded bg-white object-contain p-0.5 ring-1 ring-black/5"
      onError={() => setBroken(true)}
    />
  )
}
