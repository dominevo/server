/**
 * use-room-place — the room a person has open, which the viewer brings back when the app is opened again
 * (`useKitPlace`, host API 35, planning#1685). A viewer without it keeps the room for this run only.
 */
import { useCallback, useMemo, useState } from 'react'
import * as kit from '@dominevo/viewer-kit'
import type { KitPlace } from '@dominevo/viewer-kit'

/** How long the table waits for what a remembered page needs. */
export const ROOM_RECALL_TIMEOUT_MS = 1_000

/** One room, or the heating no room holds. */
export type RoomsScreen =
  | { readonly kind: 'room'; readonly id: string }
  | { readonly kind: 'outside' }

/** Two CCUs number their rooms alike, so the place names its CCU. */
export type RoomPlaceValue = RoomsScreen & { readonly integrationId: string }

export interface RoomPlace {
  /** `false` while the remembered room is not read yet. */
  readonly ready: boolean
  readonly value: RoomPlaceValue | null
  readonly set: (value: RoomPlaceValue | null) => void
}

function useOwnPlace(): KitPlace {
  const [value, set] = useState<unknown>(null)
  return useMemo(() => ({ ready: true, value, set }), [value])
}

/** Fixed for the life of the bundle (a viewer does not gain exports while running), so the hook order is stable. */
const usePlace: (name: string) => KitPlace =
  typeof kit.useKitPlace === 'function' ? kit.useKitPlace : useOwnPlace

/** The room a remembered value names; `null` for a shape this version does not know. */
export function parseRoomPlace(value: unknown): RoomPlaceValue | null {
  if (typeof value !== 'object' || value === null) return null
  if (!('integrationId' in value) || !('kind' in value)) return null
  const { integrationId, kind } = value
  if (typeof integrationId !== 'string') return null
  if (kind === 'outside') return { integrationId, kind }
  if (kind !== 'room' || !('id' in value) || typeof value.id !== 'string') return null
  return { integrationId, kind, id: value.id }
}

export function useRoomPlace(): RoomPlace {
  const { ready, value, set } = usePlace('room')
  const parsed = useMemo(() => parseRoomPlace(value), [value])
  const put = useCallback(
    (next: RoomPlaceValue | null): void => set(next === null ? null : { ...next }),
    [set],
  )
  return { ready, value: parsed, set: put }
}
