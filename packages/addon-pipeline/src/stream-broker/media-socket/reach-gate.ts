import {
  type ConnectionPlace,
  hasPlace,
  type MediaReach,
  type MediaReachKind,
} from '@dominevo/types'
import { reachKindOfStart, type StreamGate } from '../media-session/index.js'
import { CAMERA_STREAMS_PER_PERSON } from './limits.js'

/** Whose stream it is: a person, in their app or in the live view of a notification. */
export interface StreamViewer {
  readonly userId: string
  readonly place: ConnectionPlace
}

/** How many streams of each camera are open over all connections, and how many of them are whose. */
export class CameraPlaces {
  /** camera -> who has each open stream. */
  private readonly taken = new Map<number, readonly StreamViewer[]>()

  constructor(private readonly max: () => number) {}

  /** What gives the place back, or for whom there is none left: anybody, or this person. */
  take(camera: number, viewer: StreamViewer): (() => void) | 'camera' | 'person' {
    const open = this.taken.get(camera) ?? []
    if (open.length >= this.max()) return 'camera'
    const own = open.filter((who) => who.userId === viewer.userId).map((who) => who.place)
    if (!hasPlace(own, viewer.place, CAMERA_STREAMS_PER_PERSON)) return 'person'
    this.taken.set(camera, [...open, viewer])
    return () => {
      const now = this.taken.get(camera) ?? []
      const at = now.indexOf(viewer)
      const left = now.filter((_who, index) => index !== at)
      if (left.length > 0) this.taken.set(camera, left)
      else this.taken.delete(camera)
    }
  }

  get size(): number {
    return this.taken.size
  }
}

const NO_PLACE = {
  camera: 'too many streams of this camera',
  person: 'too many streams of this camera for one person',
} as const

/**
 * The judge of one connection: the cameras the hub wrote on its upgrade. A camera outside them and one
 * that does not exist are the same to it, so they get the same answer.
 */
export function createReachGate(
  reach: MediaReach,
  places: CameraPlaces,
  viewer: StreamViewer,
): StreamGate {
  const mayPlay = (camera: number, kind: MediaReachKind): boolean => reach[kind].has(camera)
  return {
    mayPlay,
    enter: ({ camera, start }) => {
      if (!mayPlay(camera, reachKindOfStart(start))) {
        const refusal = { reason: 'not-found', fallback: false } as const
        return { ok: false, refusal, detail: `not in the ${reachKindOfStart(start)} reach` }
      }
      const place = places.take(camera, viewer)
      if (typeof place === 'string') {
        const refusal = { reason: 'busy', fallback: false } as const
        return { ok: false, refusal, detail: NO_PLACE[place] }
      }
      return { ok: true, leave: place }
    },
  }
}
