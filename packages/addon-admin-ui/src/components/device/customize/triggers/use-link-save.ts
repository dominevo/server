/**
 * Writes the pending edits of one side of a device's links. The first write on a
 * block names the stamp its draft was made from, never a newer read's: a change
 * made elsewhere meanwhile is refused, not overwritten. The next write on the same
 * block names the stamp the first returned (D1098): an edit followed by a toggle
 * is two writes of one block.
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
import type { DraftOp, LandedOp } from './trigger-draft'

/** What an edit of a stored trigger writes: its code, nothing else. */
interface TriggerCodePatch {
  readonly code: string | undefined
}

/** Runs the ops in order and stops at the first refusal, which it throws. */
export type WriteLinks = (
  ops: readonly DraftOp[],
  /** Told of every write that landed: after a refusal the draft goes on from there. */
  onLanded: (landed: LandedOp) => void,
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

  return async (ops, onLanded) => {
    // What our own writes returned; a block not written yet goes by its draft's stamp.
    const written = new Map<string, number>()
    const landed = (op: DraftOp, blockId: string, updatedAt: number): void => {
      written.set(blockId, updatedAt)
      onLanded({ op, updatedAt })
    }
    for (const op of ops) {
      if (op.kind === 'delete') {
        const { blockId, expectedUpdatedAt } = op
        await remove.mutateAsync({ blockId, expectedUpdatedAt })
        onLanded({ op, updatedAt: null })
      } else if (op.kind === 'update') {
        const { blockId, updatedAt } = op.instance
        const saved = await update.mutateAsync({
          blockId,
          block: codeOf(op.instance),
          expectedUpdatedAt: written.get(blockId) ?? updatedAt,
        })
        landed(op, blockId, saved.block.updatedAt)
      } else if (op.kind === 'enable') {
        const saved = await setEnabled.mutateAsync({
          blockId: op.blockId,
          enabled: op.enabled,
          expectedUpdatedAt: written.get(op.blockId) ?? op.expectedUpdatedAt,
        })
        landed(op, op.blockId, saved.block.updatedAt)
      } else {
        await create.mutateAsync({ block: blockOf(op.instance) })
        onLanded({ op, updatedAt: null })
      }
    }
  }
}
