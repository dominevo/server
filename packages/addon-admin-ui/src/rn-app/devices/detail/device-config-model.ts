/**
 * device-config-model — the Config tab of a device, pure. The hub merges every provider's settings
 * of a device into one form (`getDeviceAggregate`); which of its sections belong to Config, in what
 * order, and what a role may edit are the engine's rules, the same ones the web device page applies.
 * This file only arranges the result for a phone: a row per section, opened as a sheet.
 *
 * The aggregate's live sections are not drawn here (the State tab shows what a device reports); they
 * still feed `showWhen`, as on the web.
 */
import type { ConfigUISchemaWithValues } from '@dominevo/types'
import {
  buildVisibilityContext,
  enforceRoleAcl,
  isConfigTabSection,
  orderSections,
  planSettingsForm,
} from '@dominevo/ui-library/headless'
import { parseSettingsSchema, type FormValues } from '../../forms/form-schema.js'
import { NATIVE_FIELD_WIDGETS } from '../../forms/native-fields.js'
import { sheetPlan, type LeftOutField, type SheetCaller } from '../../forms/sheet-model.js'
import { isRecord, type Parser } from '../../shared/parse.js'
import type { ReadState } from '../../shared/read-model.js'

/** A device's settings form and the form of what it reports; either is `null` when nothing serves it. */
export interface DeviceAggregate {
  readonly settings: ConfigUISchemaWithValues | null
  readonly live: ConfigUISchemaWithValues | null
}

function parseSide(raw: unknown): ConfigUISchemaWithValues | null | undefined {
  if (raw === null || raw === undefined) return null
  return parseSettingsSchema(raw) ?? undefined
}

export const parseDeviceAggregate: Parser<DeviceAggregate> = (raw) => {
  if (!isRecord(raw)) return null
  const settings = parseSide(raw.settings)
  const live = parseSide(raw.live)
  return settings === undefined || live === undefined ? null : { settings, live }
}

/**
 * Whether the device has a Config tab: the engine's own `isConfigTabSection` over the sections, the
 * rule the web's `hasConfigTabContent` applies for a surface with no read-only extensions card.
 * `hasConfigTabContent` itself is not imported because it reaches the hub's whole capability
 * catalogue through one constant (a megabyte of bundle). The parity spec covers the no-card case
 * only: a device-type branch added to the extensions card would not show up in it.
 *
 * A read that has not answered keeps the tab: not known yet must never look like "has no settings".
 */
export function showsConfigTab(read: ReadState<DeviceAggregate>): boolean {
  if (read.status !== 'ready') return true
  return (read.data.settings?.sections ?? []).some(isConfigTabSection)
}

/** The form of the Config tab: its sections only, in the page's order, with the role's limits applied. */
export function configSchema(
  aggregate: DeviceAggregate,
  isAdmin: boolean,
): ConfigUISchemaWithValues | null {
  const { settings } = aggregate
  if (settings === null) return null
  const sections = settings.sections.filter(isConfigTabSection)
  if (sections.length === 0) return null
  const used = new Set(sections.map((section) => section.tab ?? 'general'))
  const tabs = (settings.tabs ?? []).filter((tab) => used.has(tab.id))
  return enforceRoleAcl(orderSections(tabs.length > 0 ? { tabs, sections } : { sections }), isAdmin)
}

/** What a `showWhen` may read besides the form being edited: every value of the device, live ones too. */
export function configVisibility(aggregate: DeviceAggregate): FormValues {
  return buildVisibilityContext([
    ...(aggregate.settings?.sections ?? []),
    ...(aggregate.live?.sections ?? []),
  ])
}

/** One section of the form, opened as a sheet of its own. */
export interface ConfigRow {
  readonly sectionId: string
  readonly title: string
}

/** The sections of one tab of the form. */
export interface ConfigGroup {
  readonly id: string
  readonly label: string
  readonly rows: readonly ConfigRow[]
}

export interface ConfigLayout {
  readonly groups: readonly ConfigGroup[]
  /** The settings of the device no sheet draws. */
  readonly leftOut: readonly LeftOutField[]
}

/**
 * The tab's rows: a section with something a sheet can draw is a row, under the tab the form puts it
 * in. A section with nothing to draw has no row; what it holds is counted in `leftOut`.
 */
export function configLayout(
  schema: ConfigUISchemaWithValues,
  start: FormValues,
  caller: SheetCaller,
): ConfigLayout {
  const plan = planSettingsForm(schema, start, {
    registry: NATIVE_FIELD_WIDGETS,
    isAdmin: caller.isAdmin,
    ...(caller.visibilityContext === undefined
      ? {}
      : { visibilityContext: caller.visibilityContext }),
  })
  const leftOut: LeftOutField[] = []
  const groups = plan.tabs.map((tab): ConfigGroup => {
    const rows: ConfigRow[] = []
    for (const section of plan.sections) {
      if (section.tab !== tab.id) continue
      const sheet = sheetPlan(plan, schema, start, [section.id])
      leftOut.push(...sheet.leftOut)
      if (sheet.fields.length === 0) continue
      rows.push({
        sectionId: section.id,
        title: section.title === '' ? tab.label : section.title,
      })
    }
    return { id: tab.id, label: tab.label, rows }
  })
  return { groups: groups.filter((group) => group.rows.length > 0), leftOut }
}
