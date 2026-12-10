/**
 * The native rule editor's tabs are the admin dialog's.
 *
 * The admin dialog (`NC_RULE_TABS`) and this editor read ONE shared model — keys, order and which tabs a
 * kind shows (`ruleEditorSectionsForKind`), and where the fields both editors author sit
 * (`NC_RULE_EDITOR_COMMON_FIELD_SECTION`). What is checked here is that nothing in THIS editor falls
 * outside it: a section file no tab owns, a tab with no body, a form field no tab claims, or a blocking
 * problem that points at no tab is a setting the operator can no longer reach (or a mark that points
 * nowhere) — silently, because the rule still round-trips.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  NC_RULE_EDITOR_COMMON_FIELD_SECTION,
  NC_RULE_EDITOR_SECTION_ORDER,
  ruleEditorSectionsForKind,
} from '@dominevo/types/client'
import type { NcRuleEditorCommonField, NcRuleEditorSectionKey, NcRuleKind } from '@dominevo/types'
import { emptyRuleForm, type RuleFormProblem } from '../../form/rule-editor.js'
import { NC_SUMMARY_FORM_PROBLEMS } from '../../form/system-event-delivery.js'
import {
  NC_VIEWER_SECTION_FIELDS,
  editorSectionsFor,
  type NcRuleFormField,
} from '../../form/rule-editor-sections.js'
import { RULE_PROBLEM_TAB, activeTabOf, tabsWithProblems } from '../rule-editor-tabs.js'

const KINDS: readonly NcRuleKind[] = [
  'detection',
  'sensor',
  'sound',
  'occupancy',
  'device-events',
  'system',
  'alarm',
  'mixed',
]

/** Type-level pin: a shared field name this form no longer has stops compiling here. */
type CommonFieldsMissingFromForm = Exclude<NcRuleEditorCommonField, NcRuleFormField>
const everyCommonFieldIsAFormField: [CommonFieldsMissingFromForm] extends [never] ? true : never =
  true

/** The form field whose control FIXES each blocking problem — stated here, independently of the map. */
const PROBLEM_FIXED_BY: readonly (readonly [RuleFormProblem, NcRuleFormField])[] = [
  ['name', 'name'],
  ['targets', 'targetIds'],
  ['groupingSec', 'groupingSec'],
  ['groupedConfirm', 'confirm'],
  ['actions', 'actions'],
  ['addonEventKinds', 'conditions'],
  ['summaryFamily', 'systemEventDelivery'],
  ['summaryNoSendTime', 'systemEventDelivery'],
  ['summaryDegenerateWindow', 'systemEventDelivery'],
  ['noMode', 'systemEventDelivery'],
  ['noInstantKind', 'systemEventDelivery'],
  ['summaryActions', 'actions'],
  // A non-admin cannot remove an admin's actions: the summary choice is the control they have.
  ['summaryActionsByAdmin', 'systemEventDelivery'],
]

const EDITOR_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const SECTIONS_DIR = join(EDITOR_DIR, 'sections')

/** `rule` → `RuleSection`: the file and component a tab's body is named after. */
function sectionName(key: NcRuleEditorSectionKey): string {
  return `${key.charAt(0).toUpperCase()}${key.slice(1)}Section`
}

/** `key: Component` pairs of the screen's `SECTION_COMPONENTS` table, read from its source. */
function registeredBodies(): ReadonlyMap<string, string> {
  const source = readFileSync(join(EDITOR_DIR, 'RuleEditorScreen.tsx'), 'utf8')
  const table = /const SECTION_COMPONENTS[\s\S]*?=\s*\{([\s\S]*?)\n\}/.exec(source)
  const bodies = new Map<string, string>()
  for (const match of (table?.[1] ?? '').matchAll(/^\s*(\w+):\s*(\w+),?$/gm)) {
    const [, key, component] = match
    if (key !== undefined && component !== undefined) bodies.set(key, component)
  }
  return bodies
}

describe('every section of the native editor belongs to a tab', () => {
  const owned = new Set(NC_RULE_EDITOR_SECTION_ORDER.map(sectionName))
  const files = readdirSync(SECTIONS_DIR)
    .filter((file) => file.endsWith('Section.tsx'))
    .map((file) => file.replace(/\.tsx$/, ''))

  it('has a tab for each *Section.tsx under editor/sections', () => {
    const orphans = files.filter((name) => !owned.has(name))
    expect(orphans, `section files no tab owns: ${orphans.join(', ')}`).toEqual([])
  })

  it('has a registered body for every tab an editing user can see', () => {
    const bodies = registeredBodies()
    for (const kind of KINDS) {
      for (const tab of editorSectionsFor(kind, false)) {
        expect(bodies.get(tab.key), `${kind}: tab ${tab.key} has no body`).toBe(
          sectionName(tab.key),
        )
        expect(files, `${tab.key} body has no file`).toContain(sectionName(tab.key))
      }
    }
  })

  it('registers no body for a key that is not a tab', () => {
    for (const key of registeredBodies().keys()) {
      expect(NC_RULE_EDITOR_SECTION_ORDER, key).toContain(key)
    }
  })
})

describe('every field of the form belongs to a tab', () => {
  it('claims every form field exactly once across the tabs', () => {
    const claimed = NC_RULE_EDITOR_SECTION_ORDER.flatMap((key) => NC_VIEWER_SECTION_FIELDS[key])
    expect([...claimed].toSorted()).toEqual(Object.keys(emptyRuleForm()).toSorted())
    expect(new Set(claimed).size).toBe(claimed.length)
  })

  it('shows, for each kind, the tabs the shared model says — with their claim lists', () => {
    for (const kind of KINDS) {
      const shown = editorSectionsFor(kind, true)
      expect(shown.map((tab) => tab.key)).toEqual(ruleEditorSectionsForKind(kind).map((s) => s.key))
      for (const tab of shown) expect(tab.fields).toBe(NC_VIEWER_SECTION_FIELDS[tab.key])
    }
  })

  it('puts the fields both editors author on the tab the admin dialog puts them on', () => {
    expect(everyCommonFieldIsAFormField).toBe(true)
    for (const [field, section] of Object.entries(NC_RULE_EDITOR_COMMON_FIELD_SECTION)) {
      const owner = NC_RULE_EDITOR_SECTION_ORDER.find((key) =>
        NC_VIEWER_SECTION_FIELDS[key].some((claimed) => claimed === field),
      )
      expect(owner, field).toBe(section)
    }
  })
})

describe('a tab holding a blocking problem is marked', () => {
  it('marks the tab that OWNS the field which fixes each problem, and a tab the user has', () => {
    // The owner comes from the field-claim map, never from RULE_PROBLEM_TAB itself.
    const ownerOf = (field: NcRuleFormField): NcRuleEditorSectionKey => {
      const owner = NC_RULE_EDITOR_SECTION_ORDER.find((key) =>
        NC_VIEWER_SECTION_FIELDS[key].some((claimed) => claimed === field),
      )
      if (owner === undefined) throw new Error(`no tab claims ${field}`)
      return owner
    }
    for (const problem of NC_SUMMARY_FORM_PROBLEMS) {
      expect(RULE_PROBLEM_TAB[problem], problem).toBeDefined()
    }
    expect(PROBLEM_FIXED_BY.map(([problem]) => problem).toSorted()).toEqual(
      Object.keys(RULE_PROBLEM_TAB).toSorted(),
    )
    for (const [problem, field] of PROBLEM_FIXED_BY) {
      const tab = RULE_PROBLEM_TAB[problem]
      expect(tab, `${problem} is fixed by ${field}`).toBe(ownerOf(field))
      // Visible to whoever can raise it: an admin-only problem needs the admin's tabs.
      const isAdmin = problem === 'actions' || problem === 'summaryActions'
      for (const kind of KINDS) {
        const keys = editorSectionsFor(kind, isAdmin).map((section) => section.key)
        expect(keys, `${problem} on ${kind}`).toContain(tab)
      }
    }
  })

  it('marks the tab that holds the problem, and only that one', () => {
    expect([...tabsWithProblems(['name', 'targets'])]).toEqual(['rule'])
    expect([...tabsWithProblems(['groupedConfirm', 'addonEventKinds'])].toSorted()).toEqual([
      'advanced',
      'conditions',
    ])
    expect(tabsWithProblems([]).size).toBe(0)
  })
})

/**
 * Source-level pins: this package's specs run without a React Native renderer, so "switching tabs keeps
 * the draft" and "one shared footer" are pinned on where the state and the bar are declared, not on a render.
 */
describe('the draft and the footer sit above the tabs', () => {
  const screen = readFileSync(join(EDITOR_DIR, 'RuleEditorScreen.tsx'), 'utf8')
  const sectionSources = readdirSync(SECTIONS_DIR)
    .filter((file) => file.endsWith('Section.tsx'))
    .map((file) => [file, readFileSync(join(SECTIONS_DIR, file), 'utf8')] as const)

  it('no tab body owns the draft — it is handed down, so a tab switch cannot reset it', () => {
    expect(screen.match(/useRuleDraft\(/g)?.length).toBe(1)
    for (const [file, source] of sectionSources) {
      expect(source, file).not.toMatch(/useRuleDraft/)
    }
  })

  it('the tab choice is plain state beside the draft, not part of it', () => {
    expect(screen).toMatch(/useState<NcRuleEditorSectionKey>\('rule'\)/)
  })

  it('Save / Discard is declared once and passed to the one frame; no tab draws its own', () => {
    expect(screen.match(/const footer = /g)?.length).toBe(1)
    expect(screen.match(/footer === undefined \? \{\} : \{ footer \}/g)?.length).toBe(1)
    for (const [file, source] of sectionSources) {
      expect(source, file).not.toMatch(/app\.discard|editor\.save|rules\.editor\.save/)
    }
  })
})

describe('the active tab', () => {
  const tabs = editorSectionsFor('system', false)

  it('stays while the rule still has it', () => {
    expect(activeTabOf(tabs, 'conditions')).toBe('conditions')
  })

  it('falls back to the first tab when it is gone (Devices does not exist for a system rule)', () => {
    expect(tabs.map((tab) => tab.key)).not.toContain('devices')
    expect(activeTabOf(tabs, 'devices')).toBe('rule')
  })
})
