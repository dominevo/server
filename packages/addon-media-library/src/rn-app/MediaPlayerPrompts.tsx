/**
 * MediaPlayerPrompts — what the player offers over the picture at a given moment: the next
 * episode card during the credits, "Skip intro", "Skip credits", and a computer's key list.
 */
import React from 'react'
import { MediaKeysPanel } from './MediaKeysPanel.js'
import { MediaNextCard } from './MediaNextCard.js'
import { MediaSkipIntro } from './MediaSkipIntro.js'
import { SPACING } from './media-tokens.js'
import { type MediaUrls } from './media-urls.js'
import { useMediaT } from './use-media-t.js'

/** The key list sits under the top bar. */
const KEYS_PANEL_TOP = 92
/** Room kept for the bottom controls while they are shown. */
const CONTROLS_ROOM = 128

export interface PlayerNextPrompt {
  readonly label: string
  readonly thumb: string | null
  readonly headersFor: MediaUrls['headersFor']
  /** Seconds until it starts by itself; `null` = it waits for a tap. */
  readonly seconds: number | null
  readonly onPlay: () => void
  readonly onDismiss: () => void
}

export interface MediaPlayerPromptsProps {
  readonly insets: { readonly top: number; readonly bottom: number; readonly right: number }
  readonly controlsShown: boolean
  /** What the shown controls take above the safe area, where it is not a computer's one row. */
  readonly controlsRoom?: number | null
  /** The next episode card, when it is due. */
  readonly next: PlayerNextPrompt | null
  readonly onSkipIntro: (() => void) | null
  readonly onSkipCredits: (() => void) | null
  /** A computer's key list, when open. */
  readonly keys: { readonly hasNext: boolean; readonly onClose: () => void } | null
}

export function MediaPlayerPrompts({
  insets,
  controlsShown,
  controlsRoom = null,
  next,
  onSkipIntro,
  onSkipCredits,
  keys,
}: MediaPlayerPromptsProps): React.JSX.Element {
  const t = useMediaT()
  const bottom = insets.bottom + (controlsShown ? (controlsRoom ?? CONTROLS_ROOM) : SPACING.xl)
  const right = Math.max(insets.right, SPACING.xl)
  return (
    <>
      {next !== null ? (
        <MediaNextCard
          label={next.label}
          thumb={next.thumb}
          headersFor={next.headersFor}
          seconds={next.seconds}
          bottom={bottom}
          right={right}
          onPlay={next.onPlay}
          onDismiss={next.onDismiss}
        />
      ) : null}
      {onSkipIntro !== null ? (
        <MediaSkipIntro bottom={bottom} right={right} onSkip={onSkipIntro} />
      ) : null}
      {onSkipCredits !== null ? (
        <MediaSkipIntro
          label={t('media.player.skipCredits')}
          testID="media-skip-credits"
          bottom={bottom}
          right={right}
          onSkip={onSkipCredits}
        />
      ) : null}
      {keys !== null ? (
        <MediaKeysPanel
          top={insets.top + KEYS_PANEL_TOP}
          right={Math.max(insets.right, SPACING['3xl'])}
          hasNext={keys.hasNext}
          onClose={keys.onClose}
        />
      ) : null}
    </>
  )
}
