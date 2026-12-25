import type { MediaPlayerAcceptedFormats } from '@dominevo/types'

/** One entry of the list a renderer gives of what it takes. */
interface SinkEntry {
  readonly mime: string
  /** The `DLNA.ORG_PN` profile, upper case; empty when the entry names none. */
  readonly profile: string
}

export interface ReadSink {
  readonly entries: readonly SinkEntry[]
}

export interface RendererFormats {
  readonly formats: MediaPlayerAcceptedFormats
  /** `declared`: the renderer listed video it takes. `assumed`: it did not say, the plainest stand in. */
  readonly source: 'declared' | 'assumed'
}

const CONTAINERS: ReadonlyMap<string, string> = new Map([
  ['video/mp4', 'mp4'],
  ['video/x-m4v', 'mp4'],
  ['video/x-matroska', 'mkv'],
  ['video/x-mkv', 'mkv'],
  ['video/webm', 'webm'],
  ['video/quicktime', 'mov'],
  ['video/x-msvideo', 'avi'],
  ['video/avi', 'avi'],
])

/** A codec a profile name or a codec's own MIME type states. */
const VIDEO_CODECS: readonly (readonly [RegExp, string])[] = [
  [/^AVC_/, 'h264'],
  [/^HEVC_/, 'hevc'],
]
const AUDIO_CODECS: readonly (readonly [RegExp, string])[] = [
  [/(^|_)(HE)?AAC/, 'aac'],
  [/(^|_)AC3(_|$)/, 'ac3'],
  [/(^|_)(EAC3|E-AC-3)(_|$)/, 'eac3'],
  [/(^|_)(MP3|MPEG1_L3)/, 'mp3'],
]
const AUDIO_TYPES: ReadonlyMap<string, string> = new Map([
  ['audio/mpeg', 'mp3'],
  ['audio/ac3', 'ac3'],
  ['audio/vnd.dolby.dd-raw', 'ac3'],
  ['audio/eac3', 'eac3'],
])

const ULTRA_HD = /UHD|2160|4K/

/** What every renderer that takes film files plays: used when the renderer does not say. */
const PLAINEST: MediaPlayerAcceptedFormats = {
  containers: ['mp4'],
  videoCodecs: ['h264'],
  audioCodecs: ['aac'],
  subtitleFormats: [],
  maxHeight: 1080,
  hdr: false,
}

/** The `Sink` list: comma separated, a comma inside an entry written `\,`. Unreadable entries drop out. */
export function readSink(sink: string): ReadSink {
  const entries = sink
    .split(/(?<!\\),/)
    .map((entry) => entry.trim().split(':'))
    .flatMap(([protocol, , mime, ...rest]): SinkEntry[] => {
      if (protocol?.toLowerCase() !== 'http-get' || mime === undefined || mime === '') return []
      const profile = /DLNA\.ORG_PN=([^;]+)/i.exec(rest.join(':'))?.[1] ?? ''
      return [
        {
          mime: (mime.split(';')[0] ?? '').trim().toLowerCase(),
          profile: profile.trim().toUpperCase(),
        },
      ]
    })
  return { entries }
}

const isAnything = (entry: SinkEntry): boolean => entry.mime === '*' || entry.mime === '*/*'
const isVideo = (entry: SinkEntry): boolean => entry.mime.startsWith('video/')

/** The renderer names a kind of video it takes. */
export function listsVideo(sink: ReadSink): boolean {
  return sink.entries.some(isVideo)
}

/** The renderer listed what it takes, and there is no video in it: a speaker, a photo frame. */
export function takesNoVideo(sink: ReadSink): boolean {
  return (
    sink.entries.length > 0 && !sink.entries.some((entry) => isVideo(entry) || isAnything(entry))
  )
}

/** Whether the renderer takes a file of this type. One that did not say is given only what is assumed. */
export function takesContentType(sink: ReadSink, contentType: string): boolean {
  const mime = (contentType.split(';')[0] ?? '').trim().toLowerCase()
  const listed = sink.entries.filter((entry) => !isAnything(entry))
  if (listed.length === 0) return CONTAINERS.get(mime) === 'mp4'
  const container = CONTAINERS.get(mime)
  return listed.some(
    (entry) =>
      entry.mime === mime ||
      (container !== undefined && CONTAINERS.get(entry.mime) === container) ||
      (entry.mime === 'video/*' && container === 'mp4'),
  )
}

function matches(table: readonly (readonly [RegExp, string])[], text: string): readonly string[] {
  return table.filter(([pattern]) => pattern.test(text)).map(([, codec]) => codec)
}

const distinct = (values: readonly string[]): string[] => [...new Set(values)]

/**
 * The renderer's own list in the capability's terms. The plainest film (H.264 and AAC) comes with any
 * video container it takes; every other codec only when the renderer names it. HDR has no name in
 * this list, so it is never claimed, and 4K only when a profile says so. A list that says nothing of
 * video files, or only "anything", is not a statement: the plainest formats stand in.
 */
export function acceptedFormats(sink: ReadSink): RendererFormats {
  const video = sink.entries.filter(isVideo)
  const containers = distinct(video.flatMap((entry) => CONTAINERS.get(entry.mime) ?? []))
  const profiles = video.map((entry) => entry.profile)
  if (containers.length === 0 && (video.length === 0 || video.some((e) => e.mime === 'video/*')))
    return {
      formats: {
        ...PLAINEST,
        containers: takesNoVideo(sink) ? [] : [...PLAINEST.containers],
        videoCodecs: [...PLAINEST.videoCodecs],
        audioCodecs: [...PLAINEST.audioCodecs],
        subtitleFormats: [],
      },
      source: 'assumed',
    }
  return {
    formats: {
      containers,
      videoCodecs: distinct([
        ...PLAINEST.videoCodecs,
        ...profiles.flatMap((p) => matches(VIDEO_CODECS, p)),
      ]),
      audioCodecs: distinct([
        ...PLAINEST.audioCodecs,
        ...profiles.flatMap((p) => matches(AUDIO_CODECS, p)),
        ...sink.entries.flatMap((entry) => AUDIO_TYPES.get(entry.mime) ?? []),
      ]),
      subtitleFormats: sink.entries.some((entry) => entry.mime === 'text/vtt') ? ['webvtt'] : [],
      maxHeight: profiles.some((p) => ULTRA_HD.test(p)) ? 2160 : 1080,
      hdr: false,
    },
    source: 'declared',
  }
}
