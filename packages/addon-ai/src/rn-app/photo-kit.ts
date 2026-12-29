/**
 * photo-kit — the kit's photos (`useKitImages`, planning#1665) as this app reads them. Newer than the kit's typings, so
 * its shape is written here and each piece is looked for by its name. Pure.
 */
import type { AiReach } from '@dominevo/viewer-kit'
import type { ChatPhoto } from './chat-model.js'
import { field, textOf } from './home-looks.js'

export type PhotoSource = 'camera' | 'library' | 'files'

export type PhotoProblem =
  | 'permission-denied'
  | 'type-not-supported'
  | 'too-large'
  | 'too-many'
  | 'storage-full'
  | 'failed'

export type FoundPhoto =
  | { readonly id: string; readonly state: 'here'; readonly uri: string }
  /** `unread`: nobody knows now whether it is there. */
  | { readonly id: string; readonly state: 'gone' | 'unread' }

export interface PhotosAdded {
  readonly images: readonly ChatPhoto[]
  readonly problems: readonly PhotoProblem[]
}

export interface KitPhotos {
  /** What this device has, in the order to show it; empty: no photo can be added here. */
  readonly sources: readonly PhotoSource[]
  /** Only from a tap, and in a browser before any `await`. Both lists empty: the person closed it. */
  readonly add: (source: PhotoSource, max: number) => Promise<PhotosAdded>
  readonly find: (ids: readonly string[]) => Promise<readonly FoundPhoto[]>
  readonly keep: (ids: readonly string[]) => Promise<boolean>
  readonly remove: (ids: readonly string[]) => Promise<boolean>
  /** `null` in a browser. */
  readonly openSystemSettings: (() => void) | null
}

export type UseKitPhotos = (namespace: string) => KitPhotos

/** The name is the kit's promise of the shape, as for every export of it. */
export const isPhotosHook = (value: unknown): value is UseKitPhotos => typeof value === 'function'

/** The most photos of a chat: the hub counts those of the whole conversation, which goes with every question. */
export const MOST_PHOTOS = 4

/** The model that looks at the photos for one that cannot. */
export interface PhotoEye {
  /** `null`: the hub did not say which it is. */
  readonly label: string | null
  readonly reach: Extract<AiReach, 'hub-local' | 'hub-cloud'>
  readonly provider: string | null
}

/** Of the group of who may answer a chat; `null`: there is none, or this viewer does not say it. */
export function readPhotoEye(group: unknown): PhotoEye | null {
  const seeing = field(group, 'seeing')
  const reach = field(seeing, 'reach')
  if (reach !== 'hub-local' && reach !== 'hub-cloud') return null
  return {
    label: textOf(field(seeing, 'label')),
    reach,
    provider: textOf(field(seeing, 'provider')),
  }
}
