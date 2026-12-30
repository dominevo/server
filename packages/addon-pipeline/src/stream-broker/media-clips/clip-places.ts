import {
  CLIP_FILE_HELD_MAX_BYTES,
  CLIP_STREAM_HELD_MAX_BYTES,
  CLIPS_HELD_MAX_BYTES,
  CLIPS_PER_CONNECTION,
  CLIPS_PER_HUB,
  CLIPS_PER_PERSON,
} from './limits.js'

export interface ClipOwner {
  readonly person: string
  readonly connection: string
}

/** The place of one clip that is open, and the memory that is counted for it. */
export interface ClipPlace {
  /** A file is about to be read, and may be as large as one may be. `false`: there is no room. */
  readonly holdsFile: () => boolean
  /** The file is here, and this is its size. */
  readonly fileIsHere: (bytes: number) => void
  readonly free: () => void
}

interface Taken extends ClipOwner {
  readonly heldBytes: number
}

/**
 * The clips that are open on this hub, and what they may hold together. A place or a room that is not
 * there is refused, none is taken away. A clip counts as a stream until it turns out to be a file.
 */
export class ClipPlaces {
  private readonly taken = new Map<symbol, Taken>()

  /** @returns the place, or `null` when there is none. */
  take(owner: ClipOwner): ClipPlace | null {
    const owners = [...this.taken.values()]
    const isFull =
      owners.length >= CLIPS_PER_HUB ||
      owners.filter(({ person }) => person === owner.person).length >= CLIPS_PER_PERSON ||
      owners.filter(({ connection }) => connection === owner.connection).length >=
        CLIPS_PER_CONNECTION
    const id = Symbol('clip')
    if (isFull || !this.hold(id, owner, CLIP_STREAM_HELD_MAX_BYTES)) return null
    const isTaken = (): boolean => this.taken.has(id)
    return {
      holdsFile: () => isTaken() && this.hold(id, owner, CLIP_FILE_HELD_MAX_BYTES),
      // The file and what it is taken apart into.
      fileIsHere: (bytes) => void (isTaken() && this.hold(id, owner, bytes * 2)),
      free: () => void this.taken.delete(id),
    }
  }

  get size(): number {
    return this.taken.size
  }

  private hold(id: symbol, { person, connection }: ClipOwner, heldBytes: number): boolean {
    const others = [...this.taken].filter(([other]) => other !== id)
    const held = others.reduce((sum, [, clip]) => sum + clip.heldBytes, 0)
    if (held + heldBytes > CLIPS_HELD_MAX_BYTES) return false
    this.taken.set(id, { person, connection, heldBytes })
    return true
  }
}
