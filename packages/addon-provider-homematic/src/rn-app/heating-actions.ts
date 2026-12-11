/**
 * heating-actions — the heating-group writes (create, update, delete), each behind the operator's
 * confirmation. They resolve `true` when the CCU did it; the heating read is reloaded here.
 */
import { useCallback, useMemo } from 'react'
import {
  HEATING_GROUP_TYPES,
  HeatingGroupSchema,
  OkResultSchema,
  type HeatingGroup,
} from '../ccu/ccu-schemas.js'
import type { CcuTrpc } from '../ui/ccu-client.js'
import { useCcuWrite } from './ccu-api.js'
import { useCcuT } from './use-ccu-t.js'

export type GroupType = (typeof HEATING_GROUP_TYPES)[number]

export interface GroupDraft {
  readonly name: string
  readonly type: GroupType
  readonly members: readonly string[]
}

export interface HeatingActions {
  readonly save: (group: HeatingGroup | null, draft: GroupDraft) => Promise<boolean>
  readonly remove: (group: HeatingGroup) => Promise<boolean>
}

export function useHeatingActions(
  trpc: CcuTrpc,
  integrationId: string,
  reload: () => void,
): HeatingActions {
  const t = useCcuT()
  const write = useCcuWrite(trpc)

  const save = useCallback(
    async (group: HeatingGroup | null, draft: GroupDraft): Promise<boolean> => {
      const done =
        group === null
          ? await write({
              action: 'createHeatingGroup',
              input: { integrationId, name: draft.name, type: draft.type, members: draft.members },
              schema: HeatingGroupSchema,
              title: t('heating.createTitle'),
              message: t('heating.createMessage', {
                name: draft.name.trim(),
                count: draft.members.length,
              }),
              confirmLabel: t('heating.createConfirm'),
            })
          : await write({
              action: 'updateHeatingGroup',
              input: { integrationId, id: group.id, name: draft.name, members: draft.members },
              schema: HeatingGroupSchema,
              title: t('heating.updateTitle'),
              message: t('heating.updateMessage', {
                name: group.name,
                count: draft.members.length,
              }),
              confirmLabel: t('heating.updateConfirm'),
            })
      if (done !== null) reload()
      return done !== null
    },
    [write, integrationId, t, reload],
  )

  const remove = useCallback(
    async (group: HeatingGroup): Promise<boolean> => {
      const done = await write({
        action: 'deleteHeatingGroup',
        input: { integrationId, id: group.id },
        schema: OkResultSchema,
        title: t('heating.deleteTitle'),
        message: t('heating.deleteMessage', { name: group.name }),
        confirmLabel: t('heating.deleteConfirm'),
        destructive: true,
      })
      if (done !== null) reload()
      return done !== null
    },
    [write, integrationId, t, reload],
  )

  return useMemo(() => ({ save, remove }), [save, remove])
}
