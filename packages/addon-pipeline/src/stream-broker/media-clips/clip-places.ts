import { CLIPS_PER_CONNECTION, CLIPS_PER_HUB, CLIPS_PER_PERSON } from './limits.js'

export interface ClipOwner {
  readonly person: string
  readonly connection: string
}

/** The clips that are open on this hub. A place that is not there is refused, none is taken away. */
export class ClipPlaces {
  private readonly taken = new Set<{ readonly owner: ClipOwner }>()

  /** @returns what gives the place back, or `null` when there is none. */
  take(owner: ClipOwner): (() => void) | null {
    const owners = [...this.taken].map((place) => place.owner)
    const isFull =
      owners.length >= CLIPS_PER_HUB ||
      owners.filter(({ person }) => person === owner.person).length >= CLIPS_PER_PERSON ||
      owners.filter(({ connection }) => connection === owner.connection).length >=
        CLIPS_PER_CONNECTION
    if (isFull) return null
    const place = { owner }
    this.taken.add(place)
    return () => void this.taken.delete(place)
  }

  get size(): number {
    return this.taken.size
  }
}
