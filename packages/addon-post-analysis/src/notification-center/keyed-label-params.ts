/**
 * Provider words that cross the notification outbox: a fault label, a
 * consumable's name.
 *
 * Intake freezes the English the provider stated AND the catalog reference it
 * named (`labelKey` + `labelParams`) as plain string params; the words are
 * chosen at DELIVERY (`localizedFaultParams`, `localizedItemParam`), where the
 * recipient's language is known. A row frozen before these params existed has
 * none and keeps its frozen English.
 */
import { keyedLabelText, type CatalogLookup, type KeyedLabel } from '@dominevo/types'
import { z } from 'zod'

/** The two params an item label adds to a system event's frozen `textParams`. */
const ITEM_LABEL_KEY_PARAM = 'itemLabelKey'
const ITEM_LABEL_PARAMS_PARAM = 'itemLabelParams'
/** Every active fault, JSON: `[{ code, label, labelKey?, labelParams? }]`, principal first. */
const FAULT_REFS_PARAM = 'faultRefs'
/** An addon event's label reference (`<namespace>:<key>`), frozen beside its English `eventLabel`. */
const EVENT_LABEL_KEY_PARAM = 'eventLabelKey'

/** Params that exist for the renderer only — never a template variable. */
export const KEYED_LABEL_RESERVED_PARAMS: readonly string[] = [
  ITEM_LABEL_KEY_PARAM,
  ITEM_LABEL_PARAMS_PARAM,
  FAULT_REFS_PARAM,
  EVENT_LABEL_KEY_PARAM,
]

const LabelParamsSchema = z.record(z.string(), z.string())

const FaultRefSchema = z.object({
  code: z.string(),
  label: z.string(),
  labelKey: z.string().optional(),
  labelParams: LabelParamsSchema.optional(),
})
const FaultRefsSchema = z.array(FaultRefSchema)

/** The label reference of `source` and nothing else, ready to spread onto another object. */
export function labelRefOf(source: KeyedLabel): KeyedLabel {
  return {
    ...(source.labelKey !== undefined ? { labelKey: source.labelKey } : {}),
    ...(source.labelParams !== undefined ? { labelParams: source.labelParams } : {}),
  }
}

/** What an item's label reference freezes into `textParams`. */
export function itemLabelTextParams(item: KeyedLabel): Record<string, string> {
  if (item.labelKey === undefined) return {}
  return {
    [ITEM_LABEL_KEY_PARAM]: item.labelKey,
    ...(item.labelParams !== undefined
      ? { [ITEM_LABEL_PARAMS_PARAM]: JSON.stringify(item.labelParams) }
      : {}),
  }
}

function parseJson(text: string | undefined): unknown {
  if (text === undefined) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** `{{item}}` in the recipient's language; empty when the row carries no reference. */
export function localizedItemParam(
  params: Readonly<Record<string, string>> | undefined,
  lookup: CatalogLookup,
): Record<string, string> {
  const labelKey = params?.[ITEM_LABEL_KEY_PARAM]
  const english = params?.['item']
  if (labelKey === undefined || english === undefined) return {}
  const labelParams = LabelParamsSchema.safeParse(parseJson(params?.[ITEM_LABEL_PARAMS_PARAM]))
  const text = keyedLabelText(
    english,
    { labelKey, ...(labelParams.success ? { labelParams: labelParams.data } : {}) },
    lookup,
  )
  return { item: text }
}

/** What the active faults freeze into `textParams`. */
export function faultRefsTextParams(
  faults: readonly (KeyedLabel & { readonly code: string; readonly label: string })[],
): Record<string, string> {
  if (!faults.some((f) => f.labelKey !== undefined)) return {}
  return {
    [FAULT_REFS_PARAM]: JSON.stringify(
      faults.map((f) => ({ code: f.code, label: f.label, ...labelRefOf(f) })),
    ),
  }
}

/** `{{faultLabel}}`, `{{faults}}`, `{{faultsDetail}}` in the recipient's language. */
export function localizedFaultParams(
  params: Readonly<Record<string, string>> | undefined,
  lookup: CatalogLookup,
): Record<string, string> {
  const parsed = FaultRefsSchema.safeParse(parseJson(params?.[FAULT_REFS_PARAM]))
  if (!parsed.success || parsed.data.length === 0) return {}
  const labelled = parsed.data.map((f) => ({
    code: f.code,
    text: keyedLabelText(f.label, labelRefOf(f), lookup),
  }))
  const [principal] = labelled
  return {
    faultLabel: principal?.text ?? '',
    faults: labelled.map((f) => f.text).join(', '),
    faultsDetail: labelled.map((f) => `${f.text} (${f.code})`).join(', '),
  }
}

/** What an addon event's label reference freezes into `textParams`. */
export function eventLabelTextParams(labelKey: string | undefined): Record<string, string> {
  return labelKey === undefined ? {} : { [EVENT_LABEL_KEY_PARAM]: labelKey }
}

/** `{{eventLabel}}` in the recipient's language; empty when the row carries no reference. */
export function localizedEventLabelParam(
  params: Readonly<Record<string, string>> | undefined,
  lookup: CatalogLookup,
): Record<string, string> {
  const labelKey = params?.[EVENT_LABEL_KEY_PARAM]
  const english = params?.['eventLabel']
  if (labelKey === undefined || english === undefined) return {}
  return { eventLabel: keyedLabelText(english, { labelKey }, lookup) }
}
