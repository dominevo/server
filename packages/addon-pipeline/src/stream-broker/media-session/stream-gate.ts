import type { MediaReachKind } from '@dominevo/types'
import type { OpenRefusal, OpenRequest } from './live-source.js'
import type { StreamCommand } from './media-stream.js'

export type StreamEntry =
  | {
      readonly ok: true
      /** The stream is over, however it ended. Called once. */
      leave(): void
    }
  | { readonly ok: false; readonly refusal: OpenRefusal; readonly detail: string }

/**
 * Who may watch what on this connection (planning#1368). The session asks it for EVERY `open`,
 * whatever the stream starts in, and before anything else is done with the camera; and again for every
 * command that takes a stream to another source. A camera the person may not watch and one that does
 * not exist get the same answer.
 */
export interface StreamGate {
  enter(request: OpenRequest): StreamEntry
  mayPlay(camera: number, kind: MediaReachKind): boolean
}

/** The question the API asks for what a stream starts in. */
export function reachKindOfStart(start: OpenRequest['start']): MediaReachKind {
  if (start.kind === 'live') return 'live'
  return start.kind === 'clip' ? 'clips' : 'recordings'
}

export interface CommandReach {
  /** The question behind the command, `null` for one that stays with the picture there is. */
  readonly asks: MediaReachKind | null
  /** What the stream shows once the command is done. */
  readonly shows: MediaReachKind
}

/** A command is judged by what the stream shows now, not by what it started in. */
export function reachOfCommand(command: StreamCommand['t'], showing: MediaReachKind): CommandReach {
  const stored = showing === 'clips' ? 'clips' : 'recordings'
  switch (command) {
    case 'goLive':
      return { asks: 'live', shows: 'live' }
    // Prepares a place in the recordings and leaves the picture as it is.
    case 'warm':
      return { asks: stored, shows: showing }
    case 'scrubStart':
    case 'scrubTo':
    case 'scrubCommit':
    case 'seek':
    case 'setRate':
    case 'pause':
    case 'resume':
    case 'step':
      return { asks: stored, shows: stored }
    // Sound asks for the camera again: the right to it may be gone since the stream was opened.
    case 'setAudio':
      return { asks: showing, shows: showing }
    default:
      return { asks: null, shows: showing }
  }
}
