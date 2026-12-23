/**
 * media-playability — what this device does with a file, decided from the streams the hub probed,
 * before the player opens it. Pure.
 *
 * Three answers per part of the file (its container, its picture, its sound): the device plays it,
 * never plays it, or it depends on the exact device. Only "never" refuses a file up front; "depends"
 * is tried, and explains the failure if the player then gives up. A file that was not probed is
 * tried: nothing is known against it.
 */

export interface ProbedStream {
  readonly kind: 'video' | 'audio' | 'subtitle'
  readonly codec: string
  readonly height: number | null
}

export interface ProbedFile {
  readonly container: string | null
  readonly probed: boolean
  readonly streams: readonly ProbedStream[]
}

/** The part of a file a device cannot handle. */
export type FilePart = 'container' | 'video' | 'audio'

export type Playability =
  | { readonly verdict: 'plays' }
  | { readonly verdict: 'unsure'; readonly part: FilePart }
  | { readonly verdict: 'cannot'; readonly part: FilePart }

type Support = 'yes' | 'no' | 'depends'

interface FormatSets {
  readonly plays: readonly string[]
  readonly never: readonly string[]
}

interface DeviceProfile {
  readonly container: FormatSets
  readonly video: FormatSets
  readonly audio: FormatSets
}

const OLD_CONTAINERS = ['avi', 'wmv', 'asf', 'flv', 'mpegts', 'mpeg']
const OLD_VIDEO = ['vc1', 'wmv3', 'wmv2', 'mpeg2video', 'mpeg1video', 'msmpeg4v3']
const LOSSLESS_CINEMA_AUDIO = ['dts', 'truehd', 'mlp']

/** What each kind of device plays from the file as it is (the app's player, or the browser's). */
const PROFILES: Readonly<Record<string, DeviceProfile>> = {
  ios: {
    container: { plays: ['mp4', 'mov', 'm4v'], never: ['mkv', 'webm', ...OLD_CONTAINERS] },
    video: { plays: ['h264', 'hevc'], never: ['vp8', 'vp9', 'mpeg4', ...OLD_VIDEO] },
    audio: {
      plays: ['aac', 'mp3', 'ac3', 'eac3', 'alac', 'flac'],
      never: ['opus', 'vorbis', ...LOSSLESS_CINEMA_AUDIO],
    },
  },
  android: {
    container: { plays: ['mp4', 'mov', 'm4v', 'mkv', 'webm'], never: OLD_CONTAINERS },
    video: { plays: ['h264', 'vp8', 'vp9'], never: OLD_VIDEO },
    audio: {
      plays: ['aac', 'mp3', 'opus', 'vorbis', 'flac'],
      never: LOSSLESS_CINEMA_AUDIO,
    },
  },
  web: {
    container: { plays: ['mp4', 'm4v', 'webm'], never: OLD_CONTAINERS },
    video: { plays: ['h264', 'vp8', 'vp9'], never: ['mpeg4', ...OLD_VIDEO] },
    audio: { plays: ['aac', 'mp3', 'opus', 'vorbis', 'flac'], never: LOSSLESS_CINEMA_AUDIO },
  },
}

/** The platforms a profile exists for, in the order the "also plays on" line names them. */
export const PLAY_PLATFORMS: readonly string[] = ['ios', 'android', 'web']

function support(sets: FormatSets, name: string): Support {
  const key = name.toLowerCase()
  if (sets.plays.includes(key)) return 'yes'
  return sets.never.includes(key) ? 'no' : 'depends'
}

/** The sound plays when ANY track does: the player can switch track. */
function audioSupport(sets: FormatSets, codecs: readonly string[]): Support {
  if (codecs.length === 0) return 'yes'
  const each = codecs.map((codec) => support(sets, codec))
  if (each.includes('yes')) return 'yes'
  return each.includes('depends') ? 'depends' : 'no'
}

export function judgePlayability(file: ProbedFile | null, platform: string): Playability {
  const profile = PROFILES[platform]
  if (file === null || !file.probed || profile === undefined) return { verdict: 'plays' }
  const video = file.streams.find((s) => s.kind === 'video')
  const audio = file.streams.filter((s) => s.kind === 'audio').map((s) => s.codec)
  const parts: readonly (readonly [FilePart, Support])[] = [
    ['container', file.container === null ? 'yes' : support(profile.container, file.container)],
    ['video', video === undefined ? 'yes' : support(profile.video, video.codec)],
    ['audio', audioSupport(profile.audio, audio)],
  ]
  const never = parts.find(([, s]) => s === 'no')
  if (never !== undefined) return { verdict: 'cannot', part: never[0] }
  const depends = parts.find(([, s]) => s === 'depends')
  if (depends !== undefined) return { verdict: 'unsure', part: depends[0] }
  return { verdict: 'plays' }
}

/** The other kinds of device known to play the file as it is. */
export function otherPlatformsThatPlay(
  file: ProbedFile | null,
  platform: string,
): readonly string[] {
  return PLAY_PLATFORMS.filter(
    (other) => other !== platform && judgePlayability(file, other).verdict === 'plays',
  )
}

export type DeviceKind = 'phone' | 'tablet' | 'computer'

/** A window narrower than this is a phone. */
const PHONE_MAX_SHORT_SIDE = 600
const PHONE_MAX_BROWSER_WIDTH = 720

/** The word a message uses for this device; `shortSide` is the window's shorter side (its width in a browser). */
export function deviceKind(platform: string, shortSide: number): DeviceKind {
  if (platform === 'web') return shortSide < PHONE_MAX_BROWSER_WIDTH ? 'phone' : 'computer'
  return shortSide < PHONE_MAX_SHORT_SIDE ? 'phone' : 'tablet'
}

const UHD_MIN_HEIGHT = 2160

/** The picture's resolution in plain form (`1080p`, `4K`); `null` while the height is unknown. */
export function resolutionLabel(file: ProbedFile | null): string | null {
  const height = file?.streams.find((s) => s.kind === 'video')?.height ?? null
  if (height === null || height <= 0) return null
  return height >= UHD_MIN_HEIGHT ? '4K' : `${height}p`
}
