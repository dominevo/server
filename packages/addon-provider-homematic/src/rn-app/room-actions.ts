/**
 * room-actions — the room writes of the Rooms section (create, rename, delete, channels), each behind the
 * operator's confirmation. Every one resolves `true` when the CCU did it, so the caller can close its
 * sheet or screen; the room list is reloaded here.
 */
import { useCallback, useMemo } from 'react'
import {
  CcuRoomSchema,
  OkResultSchema,
  RoomChannelsResultSchema,
  type CcuRoom,
} from '../ccu/ccu-schemas.js'
import type { CcuTrpc } from '../ui/ccu-client.js'
import { useCcuWrite } from './ccu-api.js'
import { useCcuT } from './use-ccu-t.js'

export interface RoomActions {
  readonly create: (name: string) => Promise<boolean>
  readonly rename: (room: CcuRoom, name: string) => Promise<boolean>
  readonly remove: (room: CcuRoom) => Promise<boolean>
  readonly saveChannels: (room: CcuRoom, channels: readonly string[]) => Promise<boolean>
}

export function useRoomActions(
  trpc: CcuTrpc,
  integrationId: string,
  reload: () => void,
): RoomActions {
  const t = useCcuT()
  const write = useCcuWrite(trpc)

  const create = useCallback(
    async (name: string): Promise<boolean> => {
      const done = await write({
        action: 'createCcuRoom',
        input: { integrationId, name },
        schema: CcuRoomSchema,
        title: t('rooms.createTitle'),
        message: t('rooms.createMessage', { name: name.trim() }),
        confirmLabel: t('rooms.createConfirm'),
      })
      if (done !== null) reload()
      return done !== null
    },
    [write, integrationId, t, reload],
  )

  const rename = useCallback(
    async (room: CcuRoom, name: string): Promise<boolean> => {
      const done = await write({
        action: 'renameCcuRoom',
        input: { integrationId, id: room.id, name },
        schema: OkResultSchema,
        title: t('rooms.renameTitle'),
        message: t('rooms.renameMessage', { from: room.name, to: name.trim() }),
        confirmLabel: t('rooms.renameConfirm'),
      })
      if (done !== null) reload()
      return done !== null
    },
    [write, integrationId, t, reload],
  )

  const remove = useCallback(
    async (room: CcuRoom): Promise<boolean> => {
      const done = await write({
        action: 'deleteCcuRoom',
        input: { integrationId, id: room.id },
        schema: OkResultSchema,
        title: t('rooms.deleteTitle'),
        message: t('rooms.deleteMessage', { name: room.name }),
        confirmLabel: t('rooms.deleteConfirm'),
        destructive: true,
      })
      if (done !== null) reload()
      return done !== null
    },
    [write, integrationId, t, reload],
  )

  const saveChannels = useCallback(
    async (room: CcuRoom, channels: readonly string[]): Promise<boolean> => {
      const done = await write({
        action: 'setCcuRoomChannels',
        input: { integrationId, id: room.id, channels },
        schema: RoomChannelsResultSchema,
        title: t('rooms.membersTitle'),
        message: t('rooms.membersMessage', { name: room.name, count: channels.length }),
        confirmLabel: t('rooms.membersConfirm'),
      })
      if (done !== null) reload()
      return done !== null
    },
    [write, integrationId, t, reload],
  )

  return useMemo(
    () => ({ create, rename, remove, saveChannels }),
    [create, rename, remove, saveChannels],
  )
}
