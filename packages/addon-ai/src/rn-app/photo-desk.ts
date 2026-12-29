/** photo-desk — what the conversation and its keeper ask of the kit's photos. Without them there is nothing to ask. */
import type { SessionPhotos } from './chat-session.js'
import type { KeptPhotos } from './past/chat-keeper.js'
import type { KitPhotos } from './photo-kit.js'

export type PhotoDesk = SessionPhotos & KeptPhotos

export function photoDeskOf(photos: KitPhotos | null): PhotoDesk {
  return {
    // An older viewer takes no photo of a chat either: all of them are left out.
    gone: async (ids) => {
      if (photos === null) return ids
      const found = await photos.find(ids)
      return found.flatMap(({ id, state }) => (state === 'gone' ? [id] : []))
    },
    // Without them none of a chat is drawn or sent, and that is what is said.
    keep: async (ids) => photos === null || (await photos.keep(ids)),
    // One that stays is deleted with its person.
    discard: (ids) => void photos?.remove(ids),
  }
}
