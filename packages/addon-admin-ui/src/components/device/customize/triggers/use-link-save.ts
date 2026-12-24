/**
 * Writes the pending edits of one side of a device's links. Each write names the
 * stamp it read and hands the next write on the same block the stamp it returned
 * (D1098): an edit followed by a toggle is two writes of one block.
 */
import {
  builtinAutomationTemplate,
  LINKED_TRIGGER_TEMPLATE_ID,
  type LinkedTriggerActionParams,
  linkedTriggerActionParamsOf,
  linkedTriggerActionValues,
  type TemplateInstance,
} from '@dominevo/types'
import {
  useCoreBlocksCreate,
  useCoreBlocksDelete,
  useCoreBlocksSetEnabled,
  useCoreBlocksUpdate,
} from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import { expandInstance } from '../../../../pages/build/templates/template-values'
import type { DraftOp } from './trigger-draft'

/** What an edit of a stored trigger writes: its code, nothing else. */
interface TriggerCodePatch {
  readonly code: string | undefined
}

/** The stamp a write on `blockId` carries. A block this table did not read is refused, never written blind. */
function stampOf(
  stamps: ReadonlyMap<string, number>,
  blockId: string,
  notRead: string,
): { readonly expectedUpdatedAt: number } {
  const stamp = stamps.get(blockId)
  if (stamp === undefined) throw new Error(notRead)
  return { expectedUpdatedAt: stamp }
}

/** Runs the ops in order and stops at the first refusal, which it throws. */
export type WriteLinks = (
  ops: readonly DraftOp[],
  stored: readonly TemplateInstance[],
  /** Told of every delete and create that landed: the draft must not repeat it after a refusal. */
  onLanded: (op: DraftOp) => void,
) => Promise<void>

export function useWriteLinks(): WriteLinks {
  const { t } = useTranslation()
  const create = useCoreBlocksCreate()
  const update = useCoreBlocksUpdate()
  const remove = useCoreBlocksDelete()
  const setEnabled = useCoreBlocksSetEnabled()

  const paramsOf = (instance: TemplateInstance): LinkedTriggerActionParams => {
    const params = linkedTriggerActionParamsOf(instance.values)
    if (params === null) throw new Error(t('customize.triggers.unreadableOne'))
    return params
  }
  const blockOf = (instance: TemplateInstance) => {
    const template = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)
    if (template === undefined) throw new Error(t('customize.triggers.templateMissing'))
    const block = expandInstance(
      LINKED_TRIGGER_TEMPLATE_ID,
      template.payload,
      linkedTriggerActionValues(paramsOf(instance)),
      instance.name,
      instance.enabled,
    )
    if (!block.ok) throw new Error(block.problems.map((p) => p.detail).join('; '))
    return block.input
  }
  // An edit owns the recipe only: the update is partial, so the block's name, tags,
  // integration and placement stay as stored.
  const codeOf = (instance: TemplateInstance): TriggerCodePatch => ({
    code: blockOf(instance).code,
  })

  return async (ops, stored, onLanded) => {
    const notRead = t('customize.triggers.notRead')
    const stamps = new Map<string, number>(stored.map((i) => [i.blockId, i.updatedAt]))
    for (const op of ops) {
      if (op.kind === 'delete') {
        await remove.mutateAsync({ blockId: op.blockId, ...stampOf(stamps, op.blockId, notRead) })
        onLanded(op)
      } else if (op.kind === 'update') {
        const { blockId } = op.instance
        const saved = await update.mutateAsync({
          blockId,
          block: codeOf(op.instance),
          ...stampOf(stamps, blockId, notRead),
        })
        stamps.set(blockId, saved.block.updatedAt)
      } else if (op.kind === 'enable') {
        const saved = await setEnabled.mutateAsync({
          blockId: op.blockId,
          enabled: op.enabled,
          ...stampOf(stamps, op.blockId, notRead),
        })
        stamps.set(op.blockId, saved.block.updatedAt)
      } else {
        await create.mutateAsync({ block: blockOf(op.instance) })
        onLanded(op)
      }
    }
  }
}
