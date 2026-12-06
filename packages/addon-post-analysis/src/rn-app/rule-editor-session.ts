/**
 * rule-editor-session — the state model of the pushed rule editor, pure. A session is opened once, from the
 * table row the person pressed (none for a new rule), and keeps that row for its whole life: a reload after
 * a write may drop or change the row, but never changes which screen is open or what it can do. Reloads
 * only refresh the "Notify me" state (`notifyState`).
 */
import type { NotifyTarget } from './rule-editor-access.js'
import { isNotifyMeRow, type RuleFamily, type RuleRow } from './rules-table.js'

export interface EditingRule {
  readonly family: RuleFamily
  readonly ruleId: string
}

export interface EditorSession {
  readonly editing: EditingRule
  /** The row as it was when the editor opened; absent for a new rule. */
  readonly row: RuleRow | undefined
  /** `shared`: a global rule a non-admin cannot change; `editor`: the family's editor. */
  readonly screen: 'shared' | 'editor'
}

export function openSession(editing: EditingRule, row: RuleRow | undefined): EditorSession {
  return {
    editing,
    row,
    screen: row !== undefined && isNotifyMeRow(row) ? 'shared' : 'editor',
  }
}

/** The switches: the snapshot decides WHICH notifiers; a live row, when it is still there, says if they are on. */
export function notifyState(
  session: EditorSession,
  live: RuleRow | undefined,
  held: Readonly<Record<string, boolean>>,
): readonly NotifyTarget[] {
  const base = live ?? session.row
  if (session.row === undefined || base === undefined) return []
  return session.row.ownTargetIds.map((targetId) => ({
    targetId,
    enabled: held[targetId] ?? !base.ownOptedOut.includes(targetId),
  }))
}

export interface SessionEffects {
  readonly onClose: () => void
  readonly onChanged: () => void
}

/** Save landed: the list reloads and the editor closes. */
export function onSaved(fx: SessionEffects): void {
  fx.onChanged()
  fx.onClose()
}

/** Delete / Duplicate: the action reloads on success; the editor closes only then. */
export async function runManage(
  action: () => Promise<boolean>,
  fx: Pick<SessionEffects, 'onClose'>,
): Promise<void> {
  if (await action()) fx.onClose()
}

export interface NotifyHold {
  readonly hold: (targetId: string, enabled: boolean) => void
  readonly release: (targetId: string) => void
}

/** A switch shows its new value at once and is put back when the hub refuses. */
export async function applyNotify(
  targetId: string,
  enabled: boolean,
  toggle: (targetId: string, enabled: boolean) => Promise<boolean>,
  held: NotifyHold,
): Promise<void> {
  held.hold(targetId, enabled)
  if (!(await toggle(targetId, enabled))) held.release(targetId)
}
