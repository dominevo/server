/**
 * Binding + rendered templates → the text a slot should carry. Pure: every
 * input is supplied, including the instant, so a test can pin the clock.
 *
 * The outcome is never just a string. A caller has to be able to tell
 * "gated" from "unreadable" from "unchanged" without guessing, because
 * all three look identical on the camera — and a branch that drops work
 * silently is how this repo has lost three hours of media before.
 *
 * `unreadable` carries the LAST good text and is never written: an error
 * string must not reach a camera.
 */
import type {
  OsdRenderResult,
  OsdSlotBinding,
  OsdVirtualLayer,
  OsdVirtualLine,
  TimeSite,
} from '@dominevo/types'
import { limitText } from './format.js'
import { evaluateGate, type OsdDeviceStateLookup } from './gate.js'
import type { TemplateOutcome } from './template-context.js'

export interface OsdFacts {
  readonly atMs: number
  /** The site a schedule's sun times resolve against; absent = clock only. */
  readonly site?: TimeSite
  /** Resolves the gate's `deviceState` condition. */
  readonly deviceState: OsdDeviceStateLookup
  /** Rendered named templates by id — present for every template a slot uses. */
  readonly rendered: ReadonlyMap<string, TemplateOutcome>
  /** Rendered `static` source text keyed by slot id — never shares template ids. */
  readonly renderedStatic: ReadonlyMap<string, TemplateOutcome>
}

/**
 * Render one slot. `previousText` is the last text WE wrote; when the
 * render matches it the outcome is `unchanged` and the caller must not
 * write — a slot rewritten every tick is one firmware round-trip per tick
 * per slot, for a string that did not move.
 */
export function renderSlot(
  slotId: string,
  binding: OsdSlotBinding | null,
  cameraDeviceId: number,
  facts: OsdFacts,
  previousText: string | undefined,
  /** Firmware ceiling from `osd` status for this overlay — never from the binding. */
  maxCharacters?: number,
): OsdRenderResult {
  if (binding === null) {
    return { slotId, outcome: 'unbound', text: '', reason: 'no binding for this slot' }
  }
  if (!binding.enabled) {
    return { slotId, outcome: 'disabled', text: '', reason: 'binding is switched off' }
  }

  const gate = evaluateGate({
    cameraDeviceId,
    atMs: facts.atMs,
    schedule: binding.schedule,
    ...(facts.site !== undefined ? { site: facts.site } : {}),
    conditions: binding.conditions,
    deviceState: facts.deviceState,
  })
  if (!gate.open) {
    return settle(slotId, '', previousText, 'gated', `condition "${gate.failedCondition}"`)
  }

  const source = binding.source
  if (source.kind === 'none') return settle(slotId, '', previousText, 'written')
  if (source.kind === 'static') {
    const outcome = facts.renderedStatic.get(slotId)
    if (outcome === undefined) {
      return unreadable(slotId, previousText, 'value source was not rendered')
    }
    if (!outcome.ok) return unreadable(slotId, previousText, outcome.reason)
    return settle(slotId, limitText(outcome.text.trim(), maxCharacters), previousText, 'written')
  }

  const outcome = facts.rendered.get(source.templateId)
  if (outcome === undefined) {
    return unreadable(slotId, previousText, `named template "${source.templateId}" is missing`)
  }
  if (!outcome.ok) return unreadable(slotId, previousText, outcome.reason)
  return settle(slotId, limitText(outcome.text.trim(), maxCharacters), previousText, 'written')
}

/** Slot-id prefix under which a virtual layer travels the shared render path. */
export const VIRTUAL_SLOT_PREFIX = 'virtual:'

export function virtualSlotId(layerId: string): string {
  return `${VIRTUAL_SLOT_PREFIX}${layerId}`
}

export function isVirtualSlotId(slotId: string): boolean {
  return slotId.startsWith(VIRTUAL_SLOT_PREFIX)
}

export function layerIdOfSlot(slotId: string): string {
  return slotId.slice(VIRTUAL_SLOT_PREFIX.length)
}

/** A layer is configured exactly like a slot, so it renders through the slot path. */
export function bindingOfVirtualLayer(layer: OsdVirtualLayer): OsdSlotBinding {
  return {
    enabled: layer.enabled,
    source: layer.source,
    ...(layer.schedule !== undefined ? { schedule: layer.schedule } : {}),
    ...(layer.conditions !== undefined ? { conditions: layer.conditions } : {}),
  }
}

export interface VirtualLineRender {
  /** `null` while the layer shows nothing: off, gated, empty or unreadable. */
  readonly line: OsdVirtualLine | null
  readonly outcome: OsdRenderResult['outcome']
  readonly reason?: string
}

/**
 * Render one virtual layer. No firmware ceiling is passed, so the text is never
 * truncated, and nothing here can reach a camera. A layer that cannot render
 * (a refused or missing template) has no line; it never carries a stale one.
 */
export function renderVirtualLayer(
  layer: OsdVirtualLayer,
  cameraDeviceId: number,
  facts: OsdFacts,
): VirtualLineRender {
  const result = renderSlot(
    virtualSlotId(layer.id),
    bindingOfVirtualLayer(layer),
    cameraDeviceId,
    facts,
    undefined,
    undefined,
  )
  const shown = result.outcome === 'written' && result.text !== ''
  return {
    line: shown ? { id: layer.id, text: result.text, position: layer.position } : null,
    outcome: result.outcome,
    ...(result.reason !== undefined ? { reason: result.reason } : {}),
  }
}

function unreadable(
  slotId: string,
  previousText: string | undefined,
  reason: string,
): OsdRenderResult {
  return { slotId, outcome: 'unreadable', text: previousText ?? '', reason }
}

function settle(
  slotId: string,
  text: string,
  previousText: string | undefined,
  outcome: 'written' | 'gated',
  reason?: string,
): OsdRenderResult {
  if (previousText !== undefined && previousText === text) {
    return { slotId, outcome: 'unchanged', text, reason }
  }
  return reason === undefined ? { slotId, outcome, text } : { slotId, outcome, text, reason }
}
