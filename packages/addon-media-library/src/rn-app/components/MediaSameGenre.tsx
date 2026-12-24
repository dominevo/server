/**
 * MediaSameGenre — "From your library, same genre": the other films of the library that share this
 * one's first genre. Not drawn when there is none, and never anything from outside the library.
 */
import React from 'react'
import { DEFAULT_CHOICE } from '../media-browse.js'
import { openPath } from '../media-routes.js'
import { useShelf } from '../use-media-home.js'
import { useMediaNav } from '../use-media-nav.js'
import { useMediaT } from '../use-media-t.js'
import { MediaPosterShelf } from './MediaPosterShelf.js'

const SHOWN = 12
const TILE = { width: 118, height: 177 }

export interface MediaSameGenreProps {
  readonly itemId: string
  readonly genre: string | null
}

export function MediaSameGenre({ itemId, genre }: MediaSameGenreProps): React.JSX.Element | null {
  const t = useMediaT()
  const nav = useMediaNav()
  const shelf = useShelf(
    genre === null
      ? null
      : {
          section: 'movies',
          choice: {
            ...DEFAULT_CHOICE,
            sort: { by: 'added', direction: 'desc' },
            genres: [genre],
          },
          scope: { playable: true },
        },
    // one more than shown: the film itself may be among them
    SHOWN + 1,
  )
  const others = (shelf.data?.items ?? []).filter((item) => item.id !== itemId).slice(0, SHOWN)
  if (others.length === 0) return null
  return (
    <MediaPosterShelf
      title={t('media.movie.sameGenre')}
      testID="media-same-genre"
      gutter={0}
      items={others}
      tile={TILE}
      showYear
      onOpen={(item) => nav.open(openPath(item))}
    />
  )
}
