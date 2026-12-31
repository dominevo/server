/**
 * MediaWatchlistButton — the "My list" toggle beside the Play button of a
 * series or movie: "+ My list" to add, "✓ In my list" once it is on the list.
 */
import React from 'react'
import { useMediaT } from '../use-media-t.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'

export interface MediaWatchlistButtonProps {
  readonly on: boolean
  /** Asked for the state the press wants: `true` adds, `false` removes. */
  readonly onToggle: (next: boolean) => void
  /** Take the row's free width (beside "From the beginning"). */
  readonly grow?: boolean
  /** Narrow sides, for a phone's row of several buttons. */
  readonly tight?: boolean
}

export function MediaWatchlistButton({
  on,
  onToggle,
  grow = false,
  tight = false,
}: MediaWatchlistButtonProps): React.JSX.Element {
  const t = useMediaT()
  return (
    <MediaOutlineButton
      icon={on ? 'check' : 'plus'}
      label={t(on ? 'media.watchlist.in' : 'media.watchlist.add')}
      active={on}
      grow={grow}
      tight={tight}
      testID="media-watchlist-button"
      onPress={() => onToggle(!on)}
    />
  )
}
