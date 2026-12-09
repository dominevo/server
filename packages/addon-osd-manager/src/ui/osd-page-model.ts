/**
 * Pure helpers for the OSD Manager page — no React, no I/O. Kept separate
 * from the components so the operator-facing logic (which cameras are
 * pickable, what a fresh binding looks like, how a render outcome reads)
 * is unit-testable without mounting anything.
 */
import { translate } from '../i18n/index.js'
import {
  OsdVirtualAnchorEnum,
  type NcConditions,
  type OsdRenderOutcome,
  type OsdSlotBinding,
  type OsdSlotView,
  type OsdSource,
  type OsdVirtualAnchor,
  type OsdVirtualLayer,
} from '@dominevo/types'

export interface CameraOption {
  readonly id: number
  readonly name: string
}

/** One camera row on the OSD Manager table (list + accordion detail). */
export interface OsdCameraRow {
  readonly id: number
  readonly name: string
  readonly supportsOsd: boolean
}

/** A fresh, unsaved binding draft — the form's starting point for an unbound slot. */
export function emptyBindingDraft(): OsdSlotBinding {
  return {
    enabled: true,
    source: { kind: 'none' },
  }
}

/** Operator-facing source choice — stored kinds stay `none | static | template`. */
export type OsdSourceChoice = 'none' | 'namedTemplate' | 'value'

export function choiceOfSource(source: OsdSource): OsdSourceChoice {
  if (source.kind === 'none') return 'none'
  if (source.kind === 'template') return 'namedTemplate'
  return 'value'
}

export function sourceOfChoice(
  choice: OsdSourceChoice,
  previous: OsdSource,
  templates: readonly { readonly id: string }[],
): OsdSource {
  if (choice === 'none') return { kind: 'none' }
  if (choice === 'value') {
    return previous.kind === 'static' ? previous : { kind: 'static', text: '' }
  }
  if (previous.kind === 'template') return previous
  return { kind: 'template', templateId: templates[0]?.id ?? '' }
}

/** The draft a slot editor opens with: its saved binding, or a fresh one. */
export function draftForSlot(slot: OsdSlotView): OsdSlotBinding {
  if (slot.binding === null) return emptyBindingDraft()
  if (slot.binding.conditions?.devices === undefined) return slot.binding
  return {
    ...slot.binding,
    conditions: withoutCondition(slot.binding.conditions, 'devices'),
  }
}

/** Structural equality for slot binding drafts (stable JSON round-trip). */
export function slotBindingsEqual(a: OsdSlotBinding, b: OsdSlotBinding): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export interface DirtySlotBinding {
  readonly slotId: string
  readonly binding: OsdSlotBinding
}

/**
 * Bindings the camera dialog must persist on Save.
 *
 * Unbound slots open as `{ kind: 'none' }` drafts. Persisting those on every
 * Save claimed firmware-only static text and wiped other layers — only slots
 * the operator actually changed (draft ≠ baseline) are written.
 */
export function dirtySlotBindings(
  slotIds: readonly string[],
  drafts: Readonly<Record<string, OsdSlotBinding>>,
  baseline: Readonly<Record<string, OsdSlotBinding>>,
): readonly DirtySlotBinding[] {
  const out: DirtySlotBinding[] = []
  for (const slotId of slotIds) {
    const draft = drafts[slotId]
    if (draft === undefined) continue
    const base = baseline[slotId]
    if (base !== undefined && slotBindingsEqual(draft, base)) continue
    out.push({ slotId, binding: draft })
  }
  return out
}

/** One-line human summary of a binding's source, for the slot list row. */
export function sourceSummary(
  binding: OsdSlotBinding | null,
  templateNameById?: ReadonlyMap<string, string>,
): string {
  if (binding === null) return translate('outcome.unbound')
  const source = binding.source
  if (source.kind === 'none') return translate('source.kind.none')
  if (source.kind === 'static') return translate('summary.static', { text: source.text })
  const name = templateNameById?.get(source.templateId)
  return name !== undefined && name !== '' ? name : source.templateId
}

export type OsdCameraStatus = 'unsupported' | 'disabled' | 'partial' | 'enabled'

/**
 * Camera-level OSD status, rolled up from every probed slot's binding —
 * the collapsed table row shows exactly this, never a per-slot id.
 *
 *  - `unsupported`: the camera publishes no `osd` cap at all.
 *  - `disabled`: OSD-capable, but no writable slot has an active binding.
 *  - `enabled`: OSD-capable, every writable slot has an active binding.
 *  - `partial`: OSD-capable, some writable slots are bound and some are not
 *    (or are bound but switched off) — a state worth flagging on its own,
 *    since it usually means a copy or edit only got half done.
 */
export function cameraOsdStatus(
  supportsOsd: boolean,
  slots: readonly OsdSlotView[],
): OsdCameraStatus {
  if (!supportsOsd) return 'unsupported'
  const writable = slots.filter((slot) => !slot.readOnly)
  if (writable.length === 0) return 'disabled'
  const activeCount = writable.filter((slot) => slot.binding?.enabled === true).length
  if (activeCount === 0) return 'disabled'
  if (activeCount === writable.length) return 'enabled'
  return 'partial'
}

export function cameraStatusLabel(status: OsdCameraStatus): string {
  return translate(`cameraStatus.${status}`)
}

export type OsdCameraStatusTone = 'success' | 'warning' | 'default'

const CAMERA_STATUS_TONES: Record<OsdCameraStatus, OsdCameraStatusTone> = {
  unsupported: 'default',
  disabled: 'default',
  partial: 'warning',
  enabled: 'success',
}

export function cameraStatusTone(status: OsdCameraStatus): OsdCameraStatusTone {
  return CAMERA_STATUS_TONES[status]
}

/** Short status word on a slot tab — never a raw binding blob. */
export type OsdSlotTabStatus = 'bound' | 'unbound' | 'readonly'

export function slotTabStatus(slot: OsdSlotView): OsdSlotTabStatus {
  if (slot.readOnly) return 'readonly'
  if (slot.binding !== null) return 'bound'
  return 'unbound'
}

export function slotTabStatusLabel(status: OsdSlotTabStatus): string {
  return translate(`slotStatus.${status}`)
}

/** Layers the single-camera editor may show — never template-owned / read-only. */
export function writableSlots(slots: readonly OsdSlotView[]): readonly OsdSlotView[] {
  return slots.filter((slot) => !slot.readOnly)
}

/** First writable slot, else the first slot — the tab the detail opens on. */
export function defaultActiveSlotId(slots: readonly OsdSlotView[]): string | undefined {
  const writable = slots.find((slot) => !slot.readOnly)
  return (writable ?? slots[0])?.slotId
}

export interface SourceChip {
  readonly key: string
  readonly label: string
}

/**
 * One human-facing chip per DISTINCT active source feeding this camera's
 * overlays — never a raw slot id. A template shows under its name.
 */
export function activeSourceChips(
  slots: readonly OsdSlotView[],
  templateNameById: ReadonlyMap<string, string> = new Map(),
): SourceChip[] {
  const chips = new Map<string, string>()
  for (const slot of slots) {
    const binding = slot.binding
    if (binding === null || !binding.enabled) continue
    const [key, label] = sourceChip(binding.source, templateNameById)
    chips.set(key, label)
  }
  return [...chips.entries()].map(([key, label]) => ({ key, label }))
}

function sourceChip(
  source: OsdSource,
  templateNameById: ReadonlyMap<string, string>,
): readonly [string, string] {
  if (source.kind === 'none') return ['none', translate('source.kind.none')]
  if (source.kind === 'static') return ['static', translate('source.kind.static')]
  const name = templateNameById.get(source.templateId)
  return [
    `template:${source.templateId}`,
    name !== undefined && name !== '' ? name : source.templateId,
  ]
}

export function outcomeLabel(outcome: OsdRenderOutcome): string {
  return translate(`outcome.${outcome}`)
}

export type OutcomeTone = 'success' | 'warning' | 'danger' | 'default'

const OUTCOME_TONES: Record<OsdRenderOutcome, OutcomeTone> = {
  written: 'success',
  unchanged: 'success',
  gated: 'warning',
  unreadable: 'warning',
  disabled: 'default',
  unbound: 'default',
  failed: 'danger',
}

export function outcomeTone(outcome: OsdRenderOutcome): OutcomeTone {
  return OUTCOME_TONES[outcome]
}

/** Drop a condition key, collapsing to `undefined` when nothing remains. */
export function withoutCondition(
  conditions: NcConditions | undefined,
  key: keyof NcConditions,
): NcConditions | undefined {
  if (conditions === undefined) return undefined
  const { [key]: _removed, ...rest } = conditions
  return Object.keys(rest).length === 0 ? undefined : rest
}

/** What a virtual-layer Save must write: layers added or changed, and ids dropped. */
export interface VirtualLayerChanges {
  readonly upserts: readonly OsdVirtualLayer[]
  readonly removedIds: readonly string[]
}

/** Only layers the operator changed (draft ≠ baseline) are written; a dropped layer is removed. */
export function dirtyVirtualLayers(
  drafts: readonly OsdVirtualLayer[],
  baseline: readonly OsdVirtualLayer[],
): VirtualLayerChanges {
  const base = new Map(baseline.map((layer) => [layer.id, JSON.stringify(layer)]))
  const kept = new Set(drafts.map((layer) => layer.id))
  return {
    upserts: drafts.filter((layer) => base.get(layer.id) !== JSON.stringify(layer)),
    removedIds: baseline.filter((layer) => !kept.has(layer.id)).map((layer) => layer.id),
  }
}

/** The nine anchors of the live picture, in reading order. */
export const VIRTUAL_ANCHORS: readonly OsdVirtualAnchor[] = OsdVirtualAnchorEnum.options

/** A fresh layer: static text, shown, at the ticked position. */
export function newVirtualLayer(
  existing: readonly OsdVirtualLayer[],
  position: OsdVirtualAnchor = 'top-left',
): OsdVirtualLayer {
  const taken = new Set(existing.map((layer) => layer.id))
  let n = existing.length + 1
  while (taken.has(`vl-${String(n)}`)) n += 1
  return {
    id: `vl-${String(n)}`,
    enabled: true,
    source: { kind: 'static', text: '' },
    position,
  }
}

/** The positions that hold at least one layer, in picture order. */
export function tickedPositions(layers: readonly OsdVirtualLayer[]): readonly OsdVirtualAnchor[] {
  const held = new Set(layers.map((layer) => layer.position))
  return VIRTUAL_ANCHORS.filter((anchor) => held.has(anchor))
}

/**
 * Tick or untick a position. Ticking an already held position changes nothing;
 * unticking drops every layer stored there (a stored duplicate included).
 */
export function setPositionTicked(
  layers: readonly OsdVirtualLayer[],
  position: OsdVirtualAnchor,
  ticked: boolean,
): readonly OsdVirtualLayer[] {
  const held = layers.some((layer) => layer.position === position)
  if (ticked) return held ? layers : [...layers, newVirtualLayer(layers, position)]
  return held ? layers.filter((layer) => layer.position !== position) : layers
}

/** A layer the operator set up: any source but blank text, or a schedule, or conditions. */
export function isConfiguredLayer(layer: OsdVirtualLayer): boolean {
  const blank = layer.source.kind === 'static' && layer.source.text === ''
  return !blank || layer.schedule !== undefined || layer.conditions !== undefined
}

/** The layers of `before` that `after` no longer holds. */
export function droppedLayers(
  before: readonly OsdVirtualLayer[],
  after: readonly OsdVirtualLayer[],
): readonly OsdVirtualLayer[] {
  const kept = new Set(after.map((layer) => layer.id))
  return before.filter((layer) => !kept.has(layer.id))
}

/** One tab of a virtual layer; `nth` is above 1 for a stored duplicate position. */
export interface VirtualLayerTab {
  readonly id: string
  readonly position: OsdVirtualAnchor
  readonly nth: number
}

export function virtualLayerTabs(layers: readonly OsdVirtualLayer[]): readonly VirtualLayerTab[] {
  const seen = new Map<OsdVirtualAnchor, number>()
  return layers.map((layer) => {
    const nth = (seen.get(layer.position) ?? 0) + 1
    seen.set(layer.position, nth)
    return { id: layer.id, position: layer.position, nth }
  })
}
