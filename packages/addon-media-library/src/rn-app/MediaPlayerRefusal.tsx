/**
 * MediaPlayerRefusal — what the player shows in place of the picture: the file could not be read,
 * the player really failed, or this kind of device is certain never to play the format. The last
 * is a table's verdict, not a fact about this device, so it always comes with "Try anyway"; every
 * form offers a TV when the home server can play on one.
 */
import React from 'react'
import { MediaCannotPlay, type CannotPlayAction } from './MediaCannotPlay.js'
import {
  otherPlatformsThatPlay,
  type DeviceKind,
  type Playability,
  type ProbedFile,
} from './media-playability.js'
import { cannotPlayCopy } from './media-playability-text.js'
import { useMediaT } from './use-media-t.js'

/**
 * `unsupported`: this page cannot be given the file at all. `load-failed`: the title or its file
 * could not be read. `failed`: the player gave up on it. `never`: not tried yet, refused up front.
 */
export type PlayerRefusalReason = 'unsupported' | 'load-failed' | 'failed' | 'never'

export interface PlayerRefusalInput {
  readonly supported: boolean
  readonly loadFailed: boolean
  /** The player reported an error on this file. */
  readonly failed: boolean
  readonly verdict: Playability
  /** The person asked to try a file refused up front. */
  readonly tryAnyway: boolean
}

/** Why the picture is not shown, or `null` when the player runs. */
export function playerRefusal(input: PlayerRefusalInput): PlayerRefusalReason | null {
  if (!input.supported) return 'unsupported'
  if (input.loadFailed) return 'load-failed'
  if (input.failed) return 'failed'
  return input.verdict.verdict === 'cannot' && !input.tryAnyway ? 'never' : null
}

export interface MediaPlayerRefusalProps {
  readonly reason: PlayerRefusalReason
  readonly top: number
  readonly itemKind: string
  readonly device: DeviceKind
  readonly platform: string
  readonly file: ProbedFile | null
  readonly verdict: Playability
  /** "Play on a TV"; `null` when the home server has no such service or the title is not known. */
  readonly onCast: (() => void) | null
  readonly onRetry: () => void
  readonly onTryAnyway: () => void
  readonly onClose: () => void
}

export function MediaPlayerRefusal({
  reason,
  top,
  itemKind,
  device,
  platform,
  file,
  verdict,
  onCast,
  onRetry,
  onTryAnyway,
  onClose,
}: MediaPlayerRefusalProps): React.JSX.Element {
  const t = useMediaT()
  const copy =
    reason === 'unsupported'
      ? { title: t('media.player.unsupported'), body: null, footnotes: [] }
      : cannotPlayCopy(t, {
          itemKind,
          device,
          verdict: reason === 'load-failed' ? { verdict: 'plays' } : verdict,
          also: otherPlatformsThatPlay(file, platform),
        })
  const secondary: CannotPlayAction =
    reason === 'never'
      ? { label: t('media.cannot.tryAnyway'), testID: 'media-cannot-try', onPress: onTryAnyway }
      : { label: t('media.common.retry'), testID: 'media-cannot-retry', onPress: onRetry }
  return (
    <MediaCannotPlay
      top={top}
      title={copy.title}
      body={copy.body}
      footnotes={copy.footnotes}
      primary={
        onCast === null
          ? null
          : {
              label: t('media.cast.playOnATv'),
              icon: 'cast',
              testID: 'media-cannot-cast',
              onPress: onCast,
            }
      }
      secondary={secondary}
      onClose={onClose}
    />
  )
}
