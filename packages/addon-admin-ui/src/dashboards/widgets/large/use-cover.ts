/** The picture of what a player plays, and the words for it. */
import type { DeviceTile } from '@dominevo/types'
import { useState } from 'react'
import { type Playing, usePlaying } from './use-playing'

export interface CoverRead extends Playing {
  /** `null` = none to show: nothing is known, there is none, or its address does not open. */
  readonly picture: string | null
  readonly waits: boolean
  readonly onBroken: () => void
}

export function useCover(tile: DeviceTile): CoverRead {
  const now = usePlaying(tile)
  // The address of a cover may have expired: its place is then the icon of the player.
  const [broken, setBroken] = useState<string | null>(null)
  const cover = now.playing?.artworkUrl ?? null
  const picture = cover !== null && cover !== broken ? cover : null
  return {
    ...now,
    picture,
    waits: now.on && now.read.status === 'pending',
    onBroken: () => setBroken(picture),
  }
}

export interface PlayingWords {
  readonly title: string
  /** Who it is by and what plays it; empty where the title says all there is. */
  readonly under: string
}

export function playingWords(
  playing: Playing['playing'],
  name: string,
  nameHidden: boolean,
): PlayingWords {
  const title = playing?.title ?? name
  const under = [playing?.subtitle ?? null, title === name || nameHidden ? null : name]
    .filter((one) => one !== null)
    .join(' · ')
  return { title, under }
}
