/**
 * use-photo-views — where the photos of a chat are on this phone, for drawing them. The place of a photo is never kept:
 * it is asked for once per photo and chat, and again when drawing it fails, because the viewer may have moved the file.
 */
import { createContext, useCallback, useEffect, useMemo, useState } from 'react'
import type { ChatPhoto } from './chat-model.js'
import type { FoundPhoto, KitPhotos } from './photo-kit.js'
import { useStable } from './use-stable.js'

export type PhotoPlace = FoundPhoto | undefined
export interface PhotoViews {
  /** `undefined`: not known yet. */
  readonly of: (id: string) => PhotoPlace
  /** What was at this place could not be drawn. */
  readonly failed: (id: string, uri: string) => void
  /** Drawn now, but this phone did not keep it: it will not be there again. */
  readonly unkept: (id: string) => boolean
}

const NO_VIEWS: PhotoViews = { of: () => undefined, failed: () => undefined, unkept: () => false }
export const PhotoViewsContext = createContext<PhotoViews>(NO_VIEWS)

type Places = ReadonlyMap<string, FoundPhoto>

export interface PhotoViewsInput {
  readonly kit: KitPhotos | null
  readonly shown: readonly ChatPhoto[]
  readonly unkept: readonly string[]
  readonly onLost: (ids: readonly string[]) => void
}

export function usePhotoViews({ kit, shown, unkept, onLost }: PhotoViewsInput): PhotoViews {
  const [places, setPlaces] = useState<Places>(() => new Map())
  const lose = useStable(onLost)
  const find = useCallback(
    async (ids: readonly string[], before: string | null): Promise<void> => {
      const unread = ids.map((id): FoundPhoto => ({ id, state: kit === null ? 'gone' : 'unread' }))
      const found = kit === null ? unread : await kit.find(ids).catch(() => unread)
      // The same place again would fail again.
      const next = found.map(
        (one): FoundPhoto =>
          one.state === 'here' && one.uri === before ? { id: one.id, state: 'unread' } : one,
      )
      setPlaces((now) => new Map([...now, ...next.map((one) => [one.id, one] as const)]))
      const gone = next.flatMap(({ id, state }) => (state === 'gone' ? [id] : []))
      if (gone.length > 0) lose(gone)
    },
    [kit, lose],
  )
  const wanted = [...new Set(shown.map(({ id }) => id))].filter((id) => !places.has(id)).join('\n')
  useEffect(() => {
    if (wanted !== '') void find(wanted.split('\n'), null)
  }, [wanted, find])
  return useMemo(
    () => ({
      of: (id) => places.get(id),
      failed: (id, uri) => void find([id], uri),
      unkept: (id) => unkept.includes(id),
    }),
    [places, find, unkept],
  )
}
