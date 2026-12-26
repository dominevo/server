/**
 * The page part of a media player (planning#1422): the state in the web card's words, what plays, where the track is,
 * the transport, the volume and the sources. Each command is there only when the player declares it and its provider
 * implements it.
 */
import {
  MEDIA_PLAYER_NOT_READ_AT,
  type MediaPlayerStatus,
  MediaPlayerStatusSchema,
} from '../../capabilities/media-player.cap.js'
import { RunningStateStatusSchema } from '../../capabilities/running-state.cap.js'
import { DeviceFeature } from '../device-type.js'
import { action } from './hero-contribution-kit.js'
import { type Draft, heroPhrase, type HeroPhrase, NOT_REPORTED_PHRASE } from './hero-draft.js'
import type { HeroPageInput } from './hero-page-parts.js'
import type { HeroPageMedia, HeroPageParts } from './hero-page-schema.js'
import { deriveMediaPlayerView, type MediaPlayerView } from './media-player-view.js'

const CAP = 'media-player'
type Can = (feature: DeviceFeature, method: string) => boolean
type Command = Draft<HeroPageMedia>['transport'][number]

function titleOf(view: MediaPlayerView): HeroPhrase {
  if (view.power === 'unknown') return NOT_REPORTED_PHRASE
  if (view.power !== 'on') return heroPhrase('page.media.off', 'Off')
  if (view.running === 'playing' || view.running === 'buffering')
    return heroPhrase('page.media.playing', 'Playing')
  if (view.running === 'paused') return heroPhrase('page.media.paused', 'Paused')
  return heroPhrase('page.media.on', 'On')
}

/** A player that only guesses whether it plays: play, pause and stop are separate keys, none the obvious one. */
const isBlind = (view: MediaPlayerView): boolean => view.power === 'unknown' || view.stateAssumed

function transportOf(view: MediaPlayerView, can: Can, has: (method: string) => boolean): Command[] {
  if (view.power !== 'on' && view.power !== 'unknown') return []
  const blind = isBlind(view)
  const plays = view.running === 'playing' || view.running === 'buffering'
  // On, and saying nothing of what it does: both, as on its row.
  const both = blind || view.running === 'none'
  const offered = blind || view.transport.playPause
  const main = both ? 'normal' : 'primary'
  const command = (
    id: string,
    label: HeroPhrase,
    icon: Command['icon'],
    emphasis: Command['emphasis'] = 'normal',
  ) => action(`playback.${id}`, label, icon, CAP, id, {}, emphasis)
  return [
    ...(can(DeviceFeature.MediaPlayerPrevious, 'previous')
      ? [command('previous', heroPhrase('core.playback.previous', 'Previous'), 'skip-back')]
      : []),
    ...(offered && (both || !plays) && has('play')
      ? [command('play', heroPhrase('core.playback.play', 'Play'), 'play', main)]
      : []),
    ...(offered && (both || plays) && has('pause')
      ? [command('pause', heroPhrase('core.playback.pause', 'Pause'), 'pause', main)]
      : []),
    ...(can(DeviceFeature.MediaPlayerStop, 'stop')
      ? [command('stop', heroPhrase('core.playback.stop', 'Stop'), 'square')]
      : []),
    ...(can(DeviceFeature.MediaPlayerNext, 'next')
      ? [command('next', heroPhrase('core.playback.next', 'Next'), 'skip-forward')]
      : []),
  ]
}

function muteOf(
  status: MediaPlayerStatus | null,
): Draft<NonNullable<HeroPageMedia['volume']>>['mute'] {
  const send = (muted: boolean) =>
    action(
      muted ? 'volume.mute' : 'volume.unmute',
      muted
        ? heroPhrase('core.volumeControls.turnOn.mute', 'Mute')
        : heroPhrase('core.volumeControls.turnOff.mute', 'Unmute'),
      muted ? 'volume-x' : 'volume-2',
      CAP,
      'setMute',
      { muted },
    )
  // No readback (an infrared set): a momentary key, and no state is claimed.
  return {
    reads: status?.muteReadback === true,
    on: status?.muteReadback === true ? status.isMuted : null,
    turnOn: send(true),
    turnOff: send(false),
  }
}

function volumeOf(
  view: MediaPlayerView,
  status: MediaPlayerStatus | null,
  leveled: boolean,
  can: Can,
  has: (method: string) => boolean,
): Draft<HeroPageMedia>['volume'] {
  if (view.power !== 'on' && view.power !== 'unknown') return null
  const level = can(DeviceFeature.MediaPlayerVolume, 'setVolume')
  const keys =
    (can(DeviceFeature.MediaPlayerVolume, 'volumeUp') ||
      can(DeviceFeature.MediaPlayerVolumeStep, 'volumeUp')) &&
    has('volumeDown')
  const mutes = can(DeviceFeature.MediaPlayerMute, 'setMute')
  if (!level && !keys && !mutes) return null
  const reported = leveled ? (status?.volumeLevel ?? null) : null
  // A slider needs the level it starts from; without one, the keys, when there are any.
  const slides = level && (reported !== null || !keys)
  return {
    level: reported,
    set: slides
      ? {
          min: 0,
          max: 100,
          step: 1,
          call: { cap: CAP, method: 'setVolume', args: {} },
          valueArg: 'volumeLevel',
        }
      : null,
    down:
      keys && !slides
        ? action(
            'volume.down',
            heroPhrase('core.volumeControls.volumeDown', 'Volume down'),
            'volume-1',
            CAP,
            'volumeDown',
          )
        : null,
    up:
      keys && !slides
        ? action(
            'volume.up',
            heroPhrase('core.volumeControls.volumeUp', 'Volume up'),
            'volume-2',
            CAP,
            'volumeUp',
          )
        : null,
    mute: mutes ? muteOf(status) : null,
  }
}

function seekOf(
  view: MediaPlayerView,
  status: MediaPlayerStatus | null,
  can: Can,
): Draft<HeroPageMedia>['seek'] {
  if (status === null || view.power !== 'on' || !can(DeviceFeature.MediaPlayerSeek, 'seek'))
    return null
  if (status.duration === null || status.duration <= 0 || status.position === null) return null
  return {
    position: status.position,
    duration: status.duration,
    playingSince: status.state === 'playing' ? status.positionUpdatedAt : null,
    call: { cap: CAP, method: 'seek', args: {} },
    valueArg: 'position',
  }
}

export function mediaPart(input: HeroPageInput): Draft<HeroPageParts> {
  if (!input.caps.includes(CAP)) return {}
  const parsed = MediaPlayerStatusSchema.safeParse(input.slices[CAP])
  // Until the first reading every field is a placeholder: `off` among them.
  const status =
    parsed.success && parsed.data.lastChangedAt !== MEDIA_PLAYER_NOT_READ_AT ? parsed.data : null
  const read = RunningStateStatusSchema.safeParse(input.slices['running-state'])
  const view = deriveMediaPlayerView(status ?? undefined, input.features, {
    running: read.success ? read.data.running : undefined,
  })
  const has = (method: string): boolean => input.implementedMethods?.[CAP]?.includes(method) ?? true
  const can: Can = (feature, method) => input.features.includes(feature) && has(method)
  const sources = view.source?.options ?? []
  const picks = sources.length > 0 && can(DeviceFeature.MediaPlayerSelectSource, 'selectSource')
  const off = view.power === 'off' || view.power === 'standby'
  return {
    media: {
      phase: view.power === 'unknown' ? 'unknown' : off ? 'off' : 'on',
      title: titleOf(view),
      since: off && status !== null && status.lastChangedAt > 0 ? status.lastChangedAt : null,
      track: view.nowPlaying?.title ?? null,
      artist: view.nowPlaying?.subtitle ?? null,
      seek: seekOf(view, status, can),
      transport: transportOf(view, can, has),
      volume: volumeOf(
        view,
        status,
        input.features.includes(DeviceFeature.MediaPlayerVolume),
        can,
        has,
      ),
      source:
        view.source === null
          ? null
          : {
              current: view.source.current === '' ? null : view.source.current,
              options: picks ? [...sources] : [],
              call: picks ? { cap: CAP, method: 'selectSource', args: {} } : null,
              valueArg: 'source',
            },
    },
  }
}
