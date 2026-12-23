/**
 * media-player-actions — which buttons the player shows and where. A phone has a top bar and a
 * centred bottom row; a computer has one bottom row with the transport at its left, no lock, and
 * the keys and full screen buttons. Pure: the screen gives each id its press.
 */
import type { Translate } from './i18n/translate.js'
import type { PlayerAction } from './MediaPlayerControls.js'

export type PlayerActionId =
  | 'cast'
  | 'tracks'
  | 'pip'
  | 'speed'
  | 'lock'
  | 'subtitle-style'
  | 'sleep'
  | 'chapters'
  | 'next'
  | 'keys'
  | 'fullscreen'

export interface PlayerActionState {
  /** A computer: a wide web window. */
  readonly wide: boolean
  readonly hasChapters: boolean
  readonly hasNext: boolean
  /** A sleep timer is running. */
  readonly sleeping: boolean
  /** This device can float the picture. */
  readonly pip: boolean
  /** Playing on a TV is offered (the hub has the service). */
  readonly cast: boolean
  readonly fullscreenAvailable: boolean
  readonly fullscreen: boolean
  readonly keysOpen: boolean
}

export interface PlayerActionRows {
  readonly top: readonly PlayerActionId[]
  readonly bottom: readonly PlayerActionId[]
  /** The next-episode button sits beside the transport instead of in the row. */
  readonly leadingNext: boolean
}

const present = (ids: readonly (PlayerActionId | false)[]): readonly PlayerActionId[] =>
  ids.filter((id): id is PlayerActionId => id !== false)

export function playerActionRows(state: PlayerActionState): PlayerActionRows {
  if (state.wide) {
    return {
      top: [],
      bottom: present([
        'speed',
        state.hasChapters && 'chapters',
        'tracks',
        'subtitle-style',
        'sleep',
        state.cast && 'cast',
        'keys',
        state.pip && 'pip',
        state.fullscreenAvailable && 'fullscreen',
      ]),
      leadingNext: state.hasNext,
    }
  }
  return {
    top: present([state.cast && 'cast', 'tracks', state.pip && 'pip']),
    bottom: present([
      'speed',
      'lock',
      'subtitle-style',
      'sleep',
      state.hasChapters && 'chapters',
      state.hasNext && 'next',
    ]),
    leadingNext: false,
  }
}

/** What the screen supplies: the words of the speed button and one press per button. */
export interface PlayerActionInput {
  readonly speed: string
  readonly on: Readonly<Record<PlayerActionId, () => void>>
}

/** One button, drawn: its glyph or word, its spoken name, whether it is lit. */
export function playerAction(
  id: PlayerActionId,
  t: Translate,
  state: PlayerActionState,
  input: PlayerActionInput,
): PlayerAction {
  const onPress = input.on[id]
  switch (id) {
    case 'cast':
      return { id, icon: 'cast', label: t('media.cast.playOn'), onPress }
    case 'tracks':
      return { id, icon: 'captions', label: t('media.player.tracks'), onPress }
    case 'pip':
      return { id, icon: 'picture-in-picture-2', label: t('media.player.pip'), onPress }
    case 'speed':
      return { id, text: input.speed, label: t('media.player.speed'), onPress }
    case 'lock':
      return { id, icon: 'lock', label: t('media.player.lock'), onPress }
    case 'subtitle-style':
      return { id, text: 'Aa', label: t('media.player.subtitleStyle'), onPress }
    case 'sleep':
      return {
        id,
        icon: 'moon',
        label: t('media.player.sleep'),
        active: state.sleeping,
        onPress,
      }
    case 'chapters':
      return { id, icon: 'list', label: t('media.player.chapters'), onPress }
    case 'next':
      return { id, icon: 'skip-forward', label: t('media.player.next'), onPress }
    case 'keys':
      return {
        id,
        icon: 'keyboard',
        label: t('media.player.keys'),
        active: state.keysOpen,
        onPress,
      }
    case 'fullscreen':
      return {
        id,
        icon: state.fullscreen ? 'minimize' : 'maximize',
        label: state.fullscreen ? t('media.player.exitFullscreen') : t('media.player.fullscreen'),
        onPress,
      }
  }
}
