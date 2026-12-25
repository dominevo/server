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

export type Support = 'yes' | 'no' | 'depends'

interface FormatSets {
  readonly plays: readonly string[]
  readonly never: readonly string[]
}

interface DeviceProfile {
  readonly container: FormatSets
  readonly video: FormatSets
  readonly audio: FormatSets
}

/** Windows-era picture formats no phone or browser player decodes. */
const WINDOWS_VIDEO = ['vc1', 'wmv3', 'wmv2', 'msmpeg4v3']
const OLD_MPEG_VIDEO = ['mpeg2video', 'mpeg1video']
/** Lossless cinema sound with no decoder in any of these players. */
const LOSSLESS_AUDIO = ['truehd', 'mlp']

/**
 * What each kind of device plays from the file as it is (the app's player, or the browser's).
 * A container is named the way the hub's probe names it: `mkv` (Matroska and WebM), `mp4` (MP4,
 * MOV, M4V), `avi`, `ts`, else the prober's own first name (`asf`, `flv`, `mpeg`). `never` holds
 * only what is CERTAIN on every device of the kind; the rest is "depends", and is tried.
 */
const PROFILES: Readonly<Record<string, DeviceProfile>> = {
  ios: {
    container: { plays: ['mp4'], never: ['mkv', 'avi', 'asf', 'flv'] },
    video: { plays: ['h264', 'hevc'], never: ['vp8', ...WINDOWS_VIDEO] },
    audio: {
      plays: ['aac', 'mp3', 'ac3', 'eac3', 'alac', 'flac'],
      never: ['vorbis', 'dts', ...LOSSLESS_AUDIO],
    },
  },
  android: {
    container: { plays: ['mp4', 'mkv'], never: ['asf'] },
    video: { plays: ['h264', 'vp8', 'vp9'], never: WINDOWS_VIDEO },
    audio: { plays: ['aac', 'mp3', 'opus', 'vorbis', 'flac'], never: LOSSLESS_AUDIO },
  },
  web: {
    container: { plays: ['mp4'], never: ['avi', 'asf', 'flv', 'mpeg'] },
    video: { plays: ['h264', 'vp8', 'vp9'], never: [...WINDOWS_VIDEO, ...OLD_MPEG_VIDEO] },
    audio: {
      plays: ['aac', 'mp3', 'opus', 'vorbis', 'flac'],
      never: ['dts', ...LOSSLESS_AUDIO],
    },
  },
}

/** Every name the tables hold, per part: the spec checks none is a name the probe never reports. */
export const FORMAT_NAMES = {
  containers: Object.values(PROFILES).flatMap((p) => [...p.container.plays, ...p.container.never]),
  video: Object.values(PROFILES).flatMap((p) => [...p.video.plays, ...p.video.never]),
  audio: Object.values(PROFILES).flatMap((p) => [...p.audio.plays, ...p.audio.never]),
} as const

/** The platforms a profile exists for, in the order the "also plays on" line names them. */
export const PLAY_PLATFORMS: readonly string[] = ['ios', 'android', 'web']

function support(sets: FormatSets, name: string): Support {
  const key = name.toLowerCase()
  if (sets.plays.includes(key)) return 'yes'
  return sets.never.includes(key) ? 'no' : 'depends'
}

/** What a kind of device does with one format; an unknown kind of device is known nothing about. */
export function formatSupport(platform: string, part: FilePart, name: string): Support {
  const profile = PROFILES[platform]
  return profile === undefined ? 'depends' : support(profile[part], name)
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
/** A browser window at least this wide is a computer's, when a mouse drives it. */
export const COMPUTER_MIN_BROWSER_WIDTH = 720

/**
 * A computer: the web build, in a wide window, driven by a mouse (a pointer that is fine and can
 * hover). A tablet's browser is as wide and has neither: it keeps the touch player.
 */
export function isComputer(platform: string, width: number, finePointer: boolean): boolean {
  return platform === 'web' && width >= COMPUTER_MIN_BROWSER_WIDTH && finePointer
}

/**
 * The word a message uses for this device; `shortSide` is the window's shorter side (its width in
 * a browser), `finePointer` whether a mouse drives the browser.
 */
export function deviceKind(platform: string, shortSide: number, finePointer = true): DeviceKind {
  if (platform === 'web') {
    if (shortSide < COMPUTER_MIN_BROWSER_WIDTH) return 'phone'
    return finePointer ? 'computer' : 'tablet'
  }
  return shortSide < PHONE_MAX_SHORT_SIDE ? 'phone' : 'tablet'
}

const UHD_MIN_HEIGHT = 2160

/** The picture's resolution in plain form (`1080p`, `4K`); `null` while the height is unknown. */
export function resolutionLabel(file: ProbedFile | null): string | null {
  const height = file?.streams.find((s) => s.kind === 'video')?.height ?? null
  if (height === null || height <= 0) return null
  return height >= UHD_MIN_HEIGHT ? '4K' : `${height}p`
}
