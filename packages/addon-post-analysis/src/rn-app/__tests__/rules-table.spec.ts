import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { deriveTableModel, initialTableState } from '@dominevo/ui-library/headless'
import { NC_RULE_KIND_SPECS } from '@dominevo/types/client'
import { NcViewerRuleSchema, type NcViewerRule } from '../nc-model.js'
import { translatorFor } from '../i18n/index.js'
import {
  buildRuleRows,
  buildRuleTable,
  duplicateInput,
  humaniseAddonId,
  kindLabelKey,
  isNotifyMeRow,
  kindOptions,
  RULE_FILTER_KIND,
  RULE_FILTER_SCOPE,
  RULE_FILTER_STATE,
  RULE_STATE_OFF,
  RULE_STATE_ON,
  ruleCameraScope,
  ruleColumnText,
  RULE_KIND_SUMMARY,
  RULE_KIND_TIMELAPSE,
  switchValue,
  type RuleRow,
  type RuleTableLabels,
} from '../rules-table.js'
import { rulePlainColumns } from '../plain-columns.js'
import {
  deleteCall,
  deleteConfirm,
  duplicateCall,
  enabledCall,
  notifyMeCall,
  notifyMeCalls,
} from '../rules-actions.js'

function rule(over: Record<string, unknown> & { id: string }): NcViewerRule {
  return NcViewerRuleSchema.parse({
    name: over.id,
    enabled: true,
    delivery: 'immediate',
    conditions: {},
    targets: [{ targetId: 't1' }],
    createdBy: 'u1',
    createdAt: 1,
    updatedAt: 1,
    readOnly: false,
    ownerUserId: 'u1',
    ...over,
  })
}

const detection = rule({
  id: 'd',
  name: 'Front door',
  conditions: { devices: [7, 8], classes: ['person'] },
})
const sound = rule({
  id: 'snd',
  name: 'Glass break',
  conditions: { audio: { kinds: ['glass-break'] } },
})
const sensor = rule({ id: 'sen', name: 'Window open', delivery: 'device-event', conditions: {} })
const series = rule({
  id: 'sc',
  name: 'New episode',
  delivery: 'system-event',
  conditions: {
    systemEvent: { kinds: ['addon-event'], addonEventKinds: ['series-scraper/episode-added'] },
  },
})
const timelapse = {
  id: 'tl',
  name: 'Garden day',
  enabled: true,
  readOnly: false,
  ownerUserId: 'u1',
  deviceIds: [7],
  targets: [{ targetId: 't1' }],
  lastGeneratedAt: 1000,
}
const summary = {
  id: 'sm',
  name: 'Morning digest',
  enabled: false,
  readOnly: false,
  ownerUserId: 'u1',
  targets: [{ targetId: 't1' }],
  generatedAt: 2000,
}

const t = translatorFor('en')
const labels: RuleTableLabels = {
  name: 'Name',
  on: 'On',
  kind: 'Kind',
  scope: 'Scope',
  targets: 'Targets',
  owner: 'Owner',
  lastFired: 'Last fired',
  filterKind: 'Kind',
  filterState: 'State',
  filterTarget: 'Target',
  filterScope: 'Scope',
  filterOwner: 'Owner',
  kindName: (kind) => t(kindLabelKey(kind)),
  scopeText: (row) => row.name,
  targetsText: (count) => `${count} targets`,
}

function allRows(): readonly RuleRow[] {
  return buildRuleRows({
    events: [detection, sound, sensor, series],
    timelapse: [timelapse],
    summary: [summary],
  })
}

describe('one table for every rule kind', () => {
  it('has one row per rule of every kind, each with its own kind', () => {
    const rows = allRows()
    expect(rows).toHaveLength(6)
    expect(rows.map((r) => r.kind)).toEqual([
      'detection',
      'sound',
      'sensor',
      'system',
      RULE_KIND_TIMELAPSE,
      RULE_KIND_SUMMARY,
    ])
    expect(new Set(rows.map((r) => r.key)).size).toBe(6)
  })

  it('offers one Kind entry per kind of the registry, plus timelapse and summary', () => {
    const offered = kindOptions(allRows(), true)
    const registry = NC_RULE_KIND_SPECS.map((s) => s.kind).filter((k) => k !== 'mixed')
    expect(offered).toEqual([...registry, RULE_KIND_TIMELAPSE, RULE_KIND_SUMMARY])
    const definition = buildRuleTable(labels, { isAdmin: true, kinds: offered })
    const model = deriveTableModel(definition, allRows(), initialTableState(definition))
    const kindFilter = model.filters.find((f) => f.id === RULE_FILTER_KIND)
    expect(kindFilter?.options.map((o) => o.value)).toEqual(offered)
  })

  it('hides the system kinds from a non-admin who owns none, and offers no owner filter', () => {
    const offered = kindOptions(
      buildRuleRows({ events: [detection], timelapse: [], summary: [] }),
      false,
    )
    expect(offered).toContain('detection')
    expect(offered).not.toContain('system')
    const definition = buildRuleTable(labels, { isAdmin: false, kinds: offered })
    expect((definition.filters ?? []).some((f) => f.id === 'owner')).toBe(false)
  })
})

describe('a rule that is not about cameras', () => {
  const rows = allRows()
  const scraper = rows.find((r) => r.ruleId === 'sc')

  it('carries no camera field and shows its source, with an icon', () => {
    expect(scraper?.cameraIds).toBeNull()
    expect(scraper?.sources).toEqual([
      { id: 'addon:series-scraper', origin: 'addon', label: 'Series scraper', icon: 'puzzle' },
    ])
    expect(humaniseAddonId('addon-series-scraper')).toBe('Series scraper')
  })

  it('a camera rule carries cameras and no source', () => {
    const cam = rows.find((r) => r.ruleId === 'd')
    expect(cam?.cameraIds).toEqual([7, 8])
    expect(cam?.sources).toEqual([])
    expect(rows.find((r) => r.ruleId === 'tl')?.cameraIds).toEqual([7])
  })

  it('one Scope filter holds the cameras and the sources; each value finds its own rules', () => {
    const definition = buildRuleTable(labels, { isAdmin: true, kinds: kindOptions(rows, true) })
    const base = initialTableState(definition)
    expect((definition.filters ?? []).map((f) => f.id)).toEqual([
      RULE_FILTER_KIND,
      RULE_FILTER_STATE,
      'target',
      RULE_FILTER_SCOPE,
      'owner',
    ])
    const byCamera = deriveTableModel(definition, rows, {
      ...base,
      filters: { [RULE_FILTER_SCOPE]: [ruleCameraScope(7)] },
    })
    expect(byCamera.rows.map((r) => r.ruleId).sort()).toEqual(['d', 'tl'])
    const bySource = deriveTableModel(definition, rows, {
      ...base,
      filters: { [RULE_FILTER_SCOPE]: ['addon:series-scraper'] },
    })
    expect(bySource.rows.map((r) => r.ruleId)).toEqual(['sc'])
    const both = deriveTableModel(definition, rows, {
      ...base,
      filters: { [RULE_FILTER_SCOPE]: [ruleCameraScope(7), 'addon:series-scraper'] },
    })
    expect(both.rows.map((r) => r.ruleId).sort()).toEqual(['d', 'sc', 'tl'])
  })

  it('State is one multi-select of On / Off, not a pair of negated chips', () => {
    const definition = buildRuleTable(labels, { isAdmin: true, kinds: kindOptions(rows, true) })
    const model = deriveTableModel(definition, rows, initialTableState(definition))
    const state = model.filters.find((f) => f.id === RULE_FILTER_STATE)
    expect(state?.options.map((o) => [o.value, o.count])).toEqual([
      [RULE_STATE_ON, 5],
      [RULE_STATE_OFF, 1],
    ])
  })

  it('the phone fold gets no camera text for it', () => {
    const definition = buildRuleTable(labels, { isAdmin: true, kinds: [] })
    const scope = definition.columns.find((c) => c.id === 'scope')
    expect(scraper !== undefined && scope?.text?.(scraper)).toBeNull()
  })
})

describe('the order is stable', () => {
  it('toggling a switch keeps every row where it was', () => {
    const rows = allRows()
    const definition = buildRuleTable(labels, { isAdmin: true, kinds: kindOptions(rows, true) })
    const state = initialTableState(definition)
    const before = deriveTableModel(definition, rows, state).rows.map((r) => r.key)
    const toggled = rows.map((r) => ({ ...r, enabled: !r.enabled }))
    const after = deriveTableModel(definition, toggled, state).rows.map((r) => r.key)
    expect(after).toEqual(before)
  })
})

function pick(rows: readonly RuleRow[], ruleId: string): RuleRow {
  const found = rows.find((r) => r.ruleId === ruleId)
  if (found === undefined) throw new Error(`no row ${ruleId}`)
  return found
}

describe('a row action', () => {
  const rows = allRows()
  const event = pick(rows, 'd')
  const family = pick(rows, 'tl')

  it('the delete confirmation names the rule', () => {
    const copy = deleteConfirm(event, t)
    expect(copy.message).toContain('Front door')
    expect(copy.title).not.toBe('')
  })

  it('routes enable, delete and duplicate to the call of the rule family', () => {
    expect(enabledCall(event, false)).toEqual({
      action: 'nc.updateRule',
      input: { ruleId: 'd', patch: { enabled: false } },
    })
    expect(deleteCall(event).action).toBe('nc.deleteRule')
    expect(deleteCall(family)).toEqual({
      action: 'nc.deleteTimelapseRule',
      input: { ruleId: 'tl' },
    })
    expect(duplicateCall(event, 'Front door (copy)').action).toBe('nc.createRule')
    expect(duplicateCall(family, 'x').action).toBe('nc.upsertTimelapseRule')
  })

  it('a duplicate is a new rule: nothing the hub stamps travels', () => {
    const copy = duplicateInput({ ...detection }, 'Front door (copy)')
    expect(copy['name']).toBe('Front door (copy)')
    for (const key of ['id', 'createdBy', 'createdAt', 'updatedAt', 'ownerUserId', 'readOnly']) {
      expect(copy).not.toHaveProperty(key)
    }
    expect(copy['targets']).toEqual(detection.targets)
  })
})

describe('Notify me: the caller opting their own notifier out of a rule', () => {
  const global = rule({
    id: 'g',
    name: 'Everyone',
    ownerUserId: undefined,
    readOnly: true,
    targets: [{ targetId: 't-own' }, { targetId: 't-other' }],
    disabledTargetIds: ['t-own'],
  })
  const rowOf = (ownIds: readonly string[]): RuleRow =>
    pick(buildRuleRows({ events: [global], timelapse: [], summary: [] }, ownIds), 'g')

  it("a global row that reaches the caller's notifier is a Notify-me row; its switch is the caller's opt-out", () => {
    const row = rowOf(['t-own'])
    expect(row.ownTargetIds).toEqual(['t-own'])
    expect(isNotifyMeRow(row)).toBe(true)
    expect(row.enabled).toBe(true)
    expect(switchValue(row)).toBe(false)
  })

  it("the Notify-me toggle calls setRuleTargetEnabled with the caller's target only", () => {
    const row = rowOf(['t-own'])
    expect(notifyMeCalls(row, true)).toEqual([
      {
        action: 'nc.setRuleTargetEnabled',
        input: { ruleId: 'g', targetId: 't-own', enabled: true },
      },
    ])
    expect(notifyMeCall(row, 't-own', false).input).toEqual({
      ruleId: 'g',
      targetId: 't-own',
      enabled: false,
    })
  })

  it("an editable rule keeps its own enabled switch; Notify me is then on the row's menu", () => {
    const row = pick(
      buildRuleRows({ events: [detection], timelapse: [], summary: [] }, ['t1']),
      'd',
    )
    expect(isNotifyMeRow(row)).toBe(false)
    expect(switchValue(row)).toBe(true)
    expect(row.ownTargetIds).toEqual(['t1'])
  })
})

describe('the Rules tab asks the hub for its own scope', () => {
  it("lists events with scope 'manage'", () => {
    const source = readFileSync(new URL('../RulesTab.tsx', import.meta.url), 'utf8')
    expect(source).toContain("SCOPE_MANAGE = { scope: 'manage' }")
    expect(source).toContain("useNcAction('nc.listRules', SCOPE_MANAGE")
  })
})

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('fixture row missing')
  return value
}

describe('the wide (columns) layout draws text for every plain column', () => {
  const row = must(allRows()[0])
  const timelapseRow = must(allRows().find((r) => r.ruleId === 'tl'))
  const plain = rulePlainColumns(labels, 'en')
  it('the tab columns carry Name, Kind and Targets text (an empty cell otherwise)', () => {
    expect(plain.name.text?.(row)).toBe('Front door')
    expect(plain.kind.text?.(row)).toBe(labels.kindName('detection'))
    expect(plain.targets.text?.(row)).toBe('1 targets')
  })
  it('Last fired is the date when the rule has one, else a dash', () => {
    expect(plain.lastFired.text?.(row)).toBe('\u2014')
    expect(plain.lastFired.text?.(timelapseRow)).not.toBe('\u2014')
  })
  it('the helper agrees', () => {
    expect(ruleColumnText(labels, 'name', row)).toBe('Front door')
  })
})
