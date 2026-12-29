/**
 * The sound of a recorded fragment as it is in the file (planning#1368): nothing is decoded here. For
 * the host of the timeline that sends AAC; the WebRTC view reads the same file with
 * `segment-audio-js.ts`.
 */
import type { AudioConfig } from '@dominevo/types'
import MP4Box, {
  type MP4ArrayBuffer,
  type MP4AudioTrack,
  type MP4File,
  type MP4Info,
  type MP4Sample,
  type SampleEntry,
} from 'mp4box'
import { aacLcConfig, declaredAacConfig } from '../aac/audio-config.js'
import { opusPacketMs } from '../aac/ogg-opus.js'

/** Why a fragment gives no sound, in the words of the wire. */
export type FragmentSilence = 'no-track' | 'unsupported-codec'

/** What one packet of a recording is. */
export type SoundShape =
  | { readonly kind: 'aac'; readonly config: AudioConfig; readonly durationMs: number }
  | { readonly kind: 'opus'; readonly channels: number; readonly durationMs: number }
  /** No packet: said over and over, so that it is known wherever the fragment is entered. */
  | { readonly kind: 'none'; readonly reason: FragmentSilence }

export interface FragmentSound {
  readonly data: Uint8Array
  /** From the first picture of the fragment. Below 0 for what was heard before it. */
  readonly ptsMs: number
  readonly sound: SoundShape
}

type FragmentTrack =
  | { readonly kind: 'aac'; readonly config: AudioConfig }
  | { readonly kind: 'opus'; readonly channels: number }

interface OpenedFile {
  readonly file: MP4File
  readonly info: MP4Info
}

const SAID_EVERY_MS = 500
const AAC_OBJECT = /^mp4a\.40\./i
const DECODER_CONFIG = 4
const DECODER_SPECIFIC = 5

/** mp4box calls back while it is given the bytes, so nothing is waited for. */
function openFile(bytes: Uint8Array): OpenedFile | null {
  const file = MP4Box.createFile()
  const seen: { info: MP4Info | null } = { info: null }
  file.onError = () => {}
  file.onReady = (info) => {
    seen.info = info
  }
  // mp4box requires `fileStart` on the buffer: a documented type boundary.
  const copy = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as MP4ArrayBuffer
  copy.fileStart = 0
  file.appendBuffer(copy)
  file.flush()
  return seen.info === null ? null : { file, info: seen.info }
}

const specificConfigOf = (entry: SampleEntry | undefined): Uint8Array | null =>
  entry?.esds?.esd?.findDescriptor(DECODER_CONFIG)?.findDescriptor(DECODER_SPECIFIC)?.data ?? null

function trackOf({ file }: OpenedFile, audio: MP4AudioTrack): FragmentTrack | null {
  const channels = audio.audio?.channel_count ?? 0
  if (/^opus$/i.test(audio.codec)) {
    return channels === 1 || channels === 2 ? { kind: 'opus', channels } : null
  }
  if (!AAC_OBJECT.test(audio.codec)) return null
  const [entry] = file.getTrackById(audio.id)?.mdia?.minf?.stbl?.stsd?.entries ?? []
  const declared = specificConfigOf(entry)
  const config =
    declared === null
      ? aacLcConfig({ sampleRate: audio.audio?.sample_rate ?? 0, channels })
      : declaredAacConfig(declared)
  return config === null ? null : { kind: 'aac', config }
}

function samplesOf(file: MP4File, ids: readonly number[]): ReadonlyMap<number, MP4Sample[]> {
  const found = new Map<number, MP4Sample[]>(ids.map((id) => [id, []]))
  file.onSamples = (id, _user, samples) => {
    found.get(id)?.push(...samples)
  }
  for (const id of ids) file.setExtractionOptions(id, null, { nbSamples: 100_000 })
  file.start()
  return found
}

const msOf = ({ timescale }: MP4Sample, ticks: number): number => (ticks / timescale) * 1000

/** Whether a fragment, or its first bytes, has sound that can be given. `null`: it says nothing. */
export function soundOfFragment(bytes: Uint8Array): FragmentTrack['kind'] | FragmentSilence | null {
  try {
    const opened = openFile(bytes)
    if (opened === null) return null
    const [audio] = opened.info.audioTracks ?? []
    if (audio === undefined) return 'no-track'
    return trackOf(opened, audio)?.kind ?? 'unsupported-codec'
  } catch {
    return null
  }
}

/** The packets of a fragment, oldest first; or, all along it, why there are none. */
export function readFragmentSound(bytes: Uint8Array): FragmentSound[] {
  const opened = openFile(bytes)
  const [video] = opened?.info.videoTracks ?? []
  if (opened === null || video === undefined) return []
  const [audio] = opened.info.audioTracks ?? []
  const track = audio === undefined ? null : trackOf(opened, audio)
  const hasTrack = audio !== undefined && track !== null
  const samples = samplesOf(opened.file, hasTrack ? [video.id, audio.id] : [video.id])
  const pictures = samples.get(video.id) ?? []
  const [first] = pictures
  if (first === undefined) return []
  const zeroMs = msOf(first, first.cts)
  if (!hasTrack) {
    const reason = audio === undefined ? 'no-track' : 'unsupported-codec'
    const last = pictures.at(-1) ?? first
    return silentUntil(msOf(last, last.cts) - zeroMs, reason)
  }
  return (samples.get(audio.id) ?? []).flatMap((sample): FragmentSound[] => {
    const data = new Uint8Array(sample.data)
    const ptsMs = msOf(sample, sample.cts) - zeroMs
    if (track.kind === 'aac') {
      const durationMs = msOf(sample, sample.duration)
      return durationMs > 0 ? [{ data, ptsMs, sound: { ...track, durationMs } }] : []
    }
    const durationMs = opusPacketMs(data)
    return durationMs === null ? [] : [{ data, ptsMs, sound: { ...track, durationMs } }]
  })
}

function silentUntil(lastMs: number, reason: FragmentSilence): FragmentSound[] {
  const count = Math.floor(lastMs / SAID_EVERY_MS) + 1
  return Array.from({ length: count }, (_, at) => ({
    data: new Uint8Array(0),
    ptsMs: at * SAID_EVERY_MS,
    sound: { kind: 'none', reason },
  }))
}
