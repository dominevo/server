/**
 * useRuleRowActions — Delete, Duplicate and the per-notifier opt-out of ONE rule row, shared by the table's
 * `⋯` menu and the pushed editor's toolbar, so the two gestures are the same code.
 */
import { useCapClient, useNotice } from '@dominevo/viewer-kit'
import { errorText, NcAnySchema, NcSuccessSchema } from './nc-model.js'
import { callNcAction, useNcConfirmedWrite } from './nc-api.js'
import { deleteCall, deleteConfirm, duplicateCall, notifyMeCall } from './rules-actions.js'
import type { RuleRow } from './rules-table.js'
import { useNcT } from './use-nc-t.js'

export interface RuleRowActions {
  /** Confirms in-app by the rule's name; `true` when the rule was deleted. */
  readonly remove: (row: RuleRow) => Promise<boolean>
  /** `true` when the copy was created. */
  readonly duplicate: (row: RuleRow) => Promise<boolean>
  /** The caller opting one of their own notifiers in or out of a rule. `true` when the hub applied it. */
  readonly toggleNotify: (row: RuleRow, targetId: string, enabled: boolean) => Promise<boolean>
}

export function useRuleRowActions(onChanged: () => void): RuleRowActions {
  const t = useNcT()
  const client = useCapClient()
  const notice = useNotice()
  const write = useNcConfirmedWrite()

  const failed = (err: unknown): false => {
    notice({ title: t('app.write.failedTitle'), message: errorText(err) })
    return false
  }

  const remove = async (row: RuleRow): Promise<boolean> => {
    const call = deleteCall(row)
    const copy = deleteConfirm(row, t)
    const done = await write({
      action: call.action,
      input: call.input,
      schema: NcSuccessSchema,
      title: copy.title,
      message: copy.message,
      confirmLabel: copy.confirmLabel,
      destructive: true,
    })
    if (done === null) return false
    onChanged()
    return true
  }

  const duplicate = async (row: RuleRow): Promise<boolean> => {
    const call = duplicateCall(row, t('app.rules.duplicateName', { name: row.name }))
    try {
      await callNcAction(client, call.action, call.input, NcAnySchema)
    } catch (err) {
      return failed(err)
    }
    onChanged()
    return true
  }

  // save-discard: instant per-notifier opt-out, a one-shot write the person asked for (planning#675)
  const toggleNotify = async (
    row: RuleRow,
    targetId: string,
    enabled: boolean,
  ): Promise<boolean> => {
    const call = notifyMeCall(row, targetId, enabled)
    try {
      await callNcAction(client, call.action, call.input, NcAnySchema)
    } catch (err) {
      return failed(err)
    }
    onChanged()
    return true
  }

  return { remove, duplicate, toggleNotify }
}
