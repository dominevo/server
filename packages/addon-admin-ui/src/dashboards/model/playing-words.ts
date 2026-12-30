/** The two lines of words of a player. Pure. */
import type { NowPlayingView } from '@dominevo/types'

export interface PlayingWords {
  readonly title: string
  /** Who it is by and what plays it; empty where the title says all there is. */
  readonly under: string
}

export function playingWords(
  playing: Pick<NowPlayingView, 'title' | 'subtitle'> | null,
  name: string,
  nameHidden: boolean,
): PlayingWords {
  const title = playing?.title ?? name
  const under = [playing?.subtitle ?? null, title === name || nameHidden ? null : name]
    .filter((one) => one !== null)
    .join(' · ')
  return { title, under }
}
