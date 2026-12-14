/**
 * The contract both renderers draw: tabs, sections, and per-field disposition,
 * computed once, purely. A web spec and a native spec render the SAME fixture
 * and compare what they drew with this plan.
 */
import type { ConfigField, ConfigSection, ConfigTabDeclaration } from '@dominevo/types'
import { resolveField, type FieldDisposition, type FieldWidgetRegistry } from './field-kinds'

export interface PlannableSchema {
  readonly tabs?: readonly ConfigTabDeclaration[]
  readonly sections: readonly (Pick<ConfigSection, 'id' | 'title'> & {
    readonly tab?: string
    readonly fields: readonly ConfigField[]
  })[]
}

export interface PlanContext {
  readonly registry: FieldWidgetRegistry<unknown>
  readonly isAdmin: boolean
  /** Read-only values that feed `showWhen` only (another tab's keys). */
  readonly visibilityContext?: Readonly<Record<string, unknown>>
  /** Tab ids this form has carried before: a slow provider dropping its tab must not move the operator. */
  readonly stickyTabs?: readonly string[]
  /**
   * Which fields a `showWhen` resolves against: the section's own (default) or every field of
   * the form, for a schema whose sections gate on one another's keys.
   */
  readonly showWhenScope?: 'section' | 'form'
}

export interface PlanField {
  readonly key: string
  readonly type: string
  readonly label: string
  readonly disposition: FieldDisposition
  /** The fields of a `group`. */
  readonly children: readonly PlanField[]
  /** The tabs of a `sub-tabs` field. */
  readonly subTabs: readonly {
    readonly id: string
    readonly label: string
    readonly fields: readonly PlanField[]
  }[]
}

export interface PlanSection {
  readonly id: string
  readonly title: string
  readonly tab: string
  /** At least one field is visible; a section with none is not drawn. */
  readonly visible: boolean
  readonly fields: readonly PlanField[]
}

export interface PlanTab {
  readonly id: string
  readonly label: string
  readonly icon: string
}

export interface FormPlan {
  readonly tabs: readonly PlanTab[]
  readonly sections: readonly PlanSection[]
}

const DEFAULT_TAB = 'general'
const AD_HOC_ICON = 'wrench'

function labelOf(field: ConfigField): string {
  return 'label' in field ? field.label : field.key
}

function planFields(
  fields: readonly ConfigField[],
  values: Readonly<Record<string, unknown>>,
  ctx: PlanContext,
  scope: readonly ConfigField[] = fields,
): readonly PlanField[] {
  return fields.map((field) => {
    const disposition = resolveField(field, {
      values,
      allFields: scope,
      registry: ctx.registry,
      isAdmin: ctx.isAdmin,
    })
    const children =
      field.type === 'group' && disposition.kind !== 'hidden'
        ? planFields(field.fields, values, ctx)
        : []
    const subTabs =
      field.type === 'sub-tabs' && disposition.kind !== 'hidden'
        ? field.tabs.map((tab) => ({
            id: tab.id,
            label: tab.label,
            fields: planFields(tab.fields, values, ctx),
          }))
        : []
    return {
      key: field.key,
      type: field.type,
      label: labelOf(field),
      disposition,
      children,
      subTabs,
    }
  })
}

function hasVisible(fields: readonly PlanField[]): boolean {
  return fields.some((f) => f.disposition.kind !== 'hidden')
}

export function planSettingsForm(
  schema: PlannableSchema,
  values: Readonly<Record<string, unknown>>,
  ctx: PlanContext,
): FormPlan {
  const visibilityValues = { ...ctx.visibilityContext, ...values }
  const formFields: readonly ConfigField[] =
    ctx.showWhenScope === 'form' ? schema.sections.flatMap((section) => section.fields) : []
  const sections = schema.sections.map((section): PlanSection => {
    const fields = planFields(
      section.fields,
      visibilityValues,
      ctx,
      ctx.showWhenScope === 'form' ? formFields : section.fields,
    )
    return {
      id: section.id,
      title: section.title,
      tab: section.tab ?? DEFAULT_TAB,
      visible: hasVisible(fields),
      fields,
    }
  })
  const declared = schema.tabs ?? []
  const known = new Set(declared.map((t) => t.id))
  const tabs: PlanTab[] = declared.map((t) => ({
    id: t.id,
    label: t.label,
    icon: t.icon,
  }))
  const addAdHoc = (id: string): void => {
    if (known.has(id)) return
    known.add(id)
    tabs.push({ id, label: id, icon: AD_HOC_ICON })
  }
  for (const section of sections) addAdHoc(section.tab)
  for (const id of ctx.stickyTabs ?? []) addAdHoc(id)
  return { tabs, sections }
}
