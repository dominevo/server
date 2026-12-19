/**
 * The inputs of a media player, as every exporter reads them: the typed
 * sources (`MediaPlayerStatus.sources`) minus the `channel` ones. A channel is
 * reached by its number through the digit keys, never offered as an input; an
 * `app` and an `input` are. HA, HomeKit and Alexa call this one function, so a
 * source the operator declares reaches all three the same way.
 */
import type { MediaSourceInfo } from '../capabilities/media-player.cap.js'
import type { MediaSourceKind } from './remote-sources.js'

/** The slice of a status the inputs are derived from. */
export interface MediaInputsFacts {
  readonly sources: readonly MediaSourceInfo[]
}

/** One input: a source that is not a channel. */
export interface MediaInput {
  readonly name: string
  readonly kind: Exclude<MediaSourceKind, 'channel'>
}

function isInput(source: MediaSourceInfo): source is MediaInput {
  return source.kind !== 'channel'
}

/** The typed sources minus `channel`, in declared order. */
export function mediaInputs(facts: MediaInputsFacts): readonly MediaInput[] {
  return facts.sources.filter(isInput)
}
