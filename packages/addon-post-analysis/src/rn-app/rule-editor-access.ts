/**
 * rule-editor-access — what the pushed rule editor lets the caller do with the rule it opened, pure.
 *
 * A new rule saves and has nothing to delete or duplicate. A rule the caller owns saves and is managed
 * (Duplicate / Delete). A shared rule that reaches a non-admin is read-only: only the per-notifier
 * "Notify me" switches act, each on one of the caller's OWN notifiers.
 */
import type { RuleRow } from './rules-table.js'

export interface NotifyTarget {
  readonly targetId: string
  /** The caller is notified on this notifier by this rule. */
  readonly enabled: boolean
}

export interface EditorAccess {
  readonly canSave: boolean
  /** Duplicate and Delete in the toolbar's overflow. */
  readonly canManage: boolean
  readonly notify: readonly NotifyTarget[]
}

export function editorAccess(row: RuleRow | undefined): EditorAccess {
  if (row === undefined) return { canSave: true, canManage: false, notify: [] }
  return {
    canSave: !row.readOnly,
    canManage: !row.readOnly,
    notify: row.ownTargetIds.map((targetId) => ({
      targetId,
      enabled: !row.ownOptedOut.includes(targetId),
    })),
  }
}

/** Leaving over unsaved edits asks first, in-app. */
export function leaveNeedsConfirm(dirty: boolean): boolean {
  return dirty
}
