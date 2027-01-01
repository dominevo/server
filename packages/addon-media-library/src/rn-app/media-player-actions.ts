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
  | 'queue'
  | 'more'
  | 'details'

export interface PlayerActionState {
  /** A computer: a wide web window. */
  readonly wide: boolean
  readonly hasChapters: boolean
  readonly hasNext: boolean
  /** A series, or a film of a collection: there is a queue to show. */
  readonly hasQueue: boolean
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
        state.hasQueue && 'queue',
        'details',
        'keys',
        state.pip && 'pip',
        state.fullscreenAvailable && 'fullscreen',
      ]),
      leadingNext: state.hasNext,
    }
  }
  return {
    top: present([state.cast && 'cast', state.pip && 'pip', 'more']),
    // 'quality' goes after 'tracks' once the hub can reduce a picture while it is watched.
    bottom: present(['tracks', state.hasQueue && 'queue', state.hasNext && 'next']),
    leadingNext: false,
  }
}

/** What the three dots of a touch screen open, top to bottom. */
export function playerMoreRows(
  state: Pick<PlayerActionState, 'hasChapters'>,
): readonly PlayerActionId[] {
  return present(['speed', 'sleep', 'lock', state.hasChapters && 'chapters', 'details'])
}

/** What the screen supplies: the words of the speed button and one press per button. */
export interface PlayerActionInput {
  readonly speed: string
  /** What the buttons under the bar say is chosen now. */
  readonly values?: Partial<Record<PlayerActionId, string>>
  /** The name of the details of what plays (an episode's, a film's); an episode's when absent. */
  readonly details?: string
  readonly on: Readonly<Record<PlayerActionId, () => void>>
}

/** One button, drawn: its glyph or word, its spoken name, whether it is lit. */
function drawn(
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
    case 'queue':
      return { id, icon: 'list-video', label: t('media.player.queue'), onPress }
    case 'details':
      return {
        id,
        icon: 'info',
        label: input.details ?? t('media.player.details.episode'),
        onPress,
      }
    case 'more':
      return {
        id,
        icon: 'ellipsis',
        label: t('media.player.more'),
        active: state.sleeping,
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

/** The buttons under a touch screen's bar say their name and what is chosen. */
export function playerAction(
  id: PlayerActionId,
  t: Translate,
  state: PlayerActionState,
  input: PlayerActionInput,
): PlayerAction {
  const action = drawn(id, t, state, input)
  const value = input.values?.[id]
  return {
    ...action,
    ...(id === 'next' ? { caption: t('media.player.nextShort') } : {}),
    ...(value === undefined ? {} : { value }),
  }
}
