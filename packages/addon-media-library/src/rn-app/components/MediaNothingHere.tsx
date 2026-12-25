/**
 * MediaNothingHere — the empty state of a page of titles. Under an age limit, or while it is not known
 * whether there is one, an empty page says nothing of the library: it says titles may be hidden.
 */
import React from 'react'
import { EmptyState } from '@dominevo/viewer-kit'
import { hiddenLine } from '../media-age.js'
import { useMyAge } from '../use-age-limits.js'
import { useMediaT } from '../use-media-t.js'

export interface MediaNothingHereProps {
  /** What the empty page says to a person without a limit. */
  readonly title: string
  readonly body?: string
}

export function MediaNothingHere({ title, body }: MediaNothingHereProps): React.JSX.Element {
  const t = useMediaT()
  const { mine } = useMyAge()
  const free = mine.kind === 'none'
  const line = free ? body : (hiddenLine(t, mine) ?? undefined)
  return (
    <EmptyState
      icon="clapperboard"
      title={free ? title : t('media.age.nothingShown')}
      {...(line === undefined ? {} : { body: line })}
    />
  )
}
