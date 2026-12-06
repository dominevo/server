import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { editorAccess, leaveNeedsConfirm } from '../rule-editor-access.js'
import { notifyMeCall } from '../rules-actions.js'
import type { RuleRow } from '../rules-table.js'

function row(over: Partial<RuleRow>): RuleRow {
  return {
    key: 'event:r1',
    family: 'event',
    ruleId: 'r1',
    name: 'Front door',
    kind: 'detection',
    enabled: true,
    readOnly: false,
    global: false,
    ownTargetIds: [],
    ownOptedOut: [],
    sources: [],
    cameraIds: null,
    classCount: 0,
    targetIds: [],
    lastFiredAt: undefined,
    stored: {},
    ...over,
  }
}

describe('editorAccess', () => {
  it('a new rule has no Delete / Duplicate and no opt-out switches', () => {
    const a = editorAccess(undefined)
    expect(a).toEqual({ canSave: true, canManage: false, notify: [] })
  })

  it('an own rule can be saved and managed, with one switch per own notifier it targets', () => {
    const a = editorAccess(row({ ownTargetIds: ['t1', 't2'], ownOptedOut: ['t2'] }))
    expect(a.canSave).toBe(true)
    expect(a.canManage).toBe(true)
    expect(a.notify).toEqual([
      { targetId: 't1', enabled: true },
      { targetId: 't2', enabled: false },
    ])
  })

  it('a global rule reaching a non-admin is read-only except the switches', () => {
    const a = editorAccess(row({ readOnly: true, global: true, ownTargetIds: ['t1'] }))
    expect(a.canSave).toBe(false)
    expect(a.canManage).toBe(false)
    expect(a.notify).toEqual([{ targetId: 't1', enabled: true }])
  })

  it('a switch writes nc.setRuleTargetEnabled for the caller target only', () => {
    const r = row({ readOnly: true, ownTargetIds: ['t1'] })
    expect(notifyMeCall(r, 't1', false)).toEqual({
      action: 'nc.setRuleTargetEnabled',
      input: { ruleId: 'r1', targetId: 't1', enabled: false },
    })
  })
})

describe('leaveNeedsConfirm', () => {
  it('asks only over unsaved edits', () => {
    expect(leaveNeedsConfirm(true)).toBe(true)
    expect(leaveNeedsConfirm(false)).toBe(false)
  })
})

describe('the editor is a pushed screen, not a sheet', () => {
  const read = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8')
  it('no rule editor draws a SheetFrame', () => {
    for (const f of [
      '../editor/RuleEditorScreen.tsx',
      '../editor/TimelapseEditorScreen.tsx',
      '../editor/SummaryEditorScreen.tsx',
      '../editor/FamilyEditorFrame.tsx',
    ]) {
      expect(read(f)).not.toContain('SheetFrame')
      expect(read(f)).toContain('PushedFrame')
    }
  })
  it('the pushed frame hides the selector, answers host Back and draws a toolbar with Back', () => {
    const src = read('../PushedFrame.tsx')
    expect(src).toContain('useAppSectionsHidden(true)')
    expect(src).toContain('useHostBack')
    expect(src).toContain('ScreenToolbar')
    expect(src).toContain('onBack')
  })
  it('RulesTab shows the editor INSTEAD of the table, never over it', () => {
    const src = read('../RulesTab.tsx')
    expect(src).toContain('RuleEditorHost')
    expect(src).not.toMatch(/<PickerSheet[^>]*>\s*<RuleEditor/)
  })
  it('Delete and Duplicate in the editor reuse the row actions hook', () => {
    expect(read('../RulesTab.tsx')).toContain('useRuleRowActions')
    expect(read('../RuleEditorHost.tsx')).toContain('useRuleRowActions')
  })
})
