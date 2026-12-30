/** What the page says about the form of a device, read off the hub's answers. */
import {
  CONTAINER_FORM_KEY,
  type DeviceFormReason,
  type DeviceFormStay,
  type DeviceForms,
  type DeviceFormThing,
  type ExternalIdentityChange,
  type SetDeviceFormResult,
} from '@dominevo/types'

const isStateChanged = (reason: DeviceFormReason): boolean => reason.code === 'state-changed'

export interface FormPreview {
  /** The hub's answer this preview is drawn from. */
  readonly result: SetDeviceFormResult
  /** Why the change is not possible; empty when it can be confirmed. */
  readonly refusals: readonly DeviceFormReason[]
  /** This preview replaced one that was no longer true when it was confirmed. */
  readonly replaced: boolean
}

/**
 * The preview an answer holds. An apply refused because the device changed carries the plan as it is
 * now: that is a new preview, and "it changed" is why it is shown, not a reason it cannot go on.
 */
export function previewOf(result: SetDeviceFormResult): FormPreview {
  const changed = result.refusals.some(isStateChanged)
  const replaced = changed && result.stamp !== null
  const refusals = result.refusals.filter((reason) => !(replaced && isStateChanged(reason)))
  return { result, refusals, replaced }
}

/** One thing that names the device: a rule, an automation, an export, a setting. */
export interface ReferenceRow {
  readonly key: string
  readonly kind: string
  readonly owner: string
  readonly refId: string
  readonly label: string
}

type Reference = DeviceFormThing

export const referenceKey = (ref: Reference): string => `${ref.owner}:${ref.kind}:${ref.refId}`

const rowOf = (ref: Reference): ReferenceRow => ({
  key: referenceKey(ref),
  kind: ref.kind,
  owner: ref.owner,
  refId: ref.refId,
  label: ref.label,
})

/** Things that may stop working or act on another control come first. */
export function staysByRisk(stays: readonly DeviceFormStay[]): readonly DeviceFormStay[] {
  return [...stays.filter((s) => s.risk !== null), ...stays.filter((s) => s.risk === null)]
}

export interface FormChangeView {
  /** The part that becomes a device of its own again; `null` when nothing is created. */
  readonly creates: string | null
  /** The device is a part of itself no longer: another part is absorbed into it. */
  readonly absorbs: boolean
  /** What goes from the device to the part that is created again. */
  readonly toPart: readonly ReferenceRow[]
  /** What comes from the absorbed part to the device. */
  readonly toDevice: readonly ReferenceRow[]
  /** Of what comes, what the device already had: the two become one. */
  readonly joined: readonly ReferenceRow[]
  readonly stays: readonly DeviceFormStay[]
  /** Addons whose settings of a part are gone. A hub that cannot name them refuses the change. */
  readonly settingsLost: readonly string[]
  /** What names the part, or is its own, and goes with it: nothing moves it to the device. */
  readonly lostWithPart: readonly ReferenceRow[]
  /** Exports the outside sees as a new device. */
  readonly newIdentity: readonly ExternalIdentityChange[]
  /** Addons that could not say what names the device: what they hold is unknown. */
  readonly unread: readonly string[]
  /** The hub has no full record of what the device took over. */
  readonly noRecord: boolean
}

/** The answer is about a conversion: a part is created again, or taken over. */
export function converts(result: SetDeviceFormResult): boolean {
  return result.back !== null || result.report !== null
}

const unique = (values: readonly string[]): readonly string[] => [...new Set(values)]

const uniqueExports = (
  exports: readonly ExternalIdentityChange[],
): readonly ExternalIdentityChange[] => [
  ...new Map(exports.map((one) => [`${one.owner}:${one.label}`, one])).values(),
]

export function changeView(result: SetDeviceFormResult): FormChangeView {
  const { back, report } = result
  const taken = report?.repoint ?? null
  const references = taken?.references ?? []
  return {
    creates: back?.creates.label ?? null,
    absorbs: report !== null,
    toPart: (back?.moves ?? []).map(rowOf),
    toDevice: references.filter((ref) => ref.outcome !== 'merged').map(rowOf),
    joined: references.filter((ref) => ref.outcome === 'merged').map(rowOf),
    stays: staysByRisk(back?.stays ?? []),
    settingsLost: unique([...(back?.lost ?? []), ...(taken?.settingsLost ?? [])]),
    lostWithPart: (report?.lost ?? []).map(rowOf),
    newIdentity: uniqueExports([
      ...(back?.externalIdentityChange ?? []),
      ...(taken?.externalIdentityChange ?? []),
    ]),
    unread: unique([
      ...(back?.unread ?? []),
      // A hub that says which owners it does not know the things of; an older one says who cannot move.
      ...(report?.unread ??
        (taken?.providers ?? []).filter((p) => p.read !== 'ok').map((p) => p.addonId)),
    ]),
    noRecord: back !== null && !back.recorded,
  }
}

/** The form the operator picked that the device has not taken; `null` when none is waiting. */
export function pickNotInForce(forms: DeviceForms): string | null {
  return forms.choice === null || forms.choice === forms.current ? null : forms.choice
}

/** The hub is still at work on the form of the device, so the answer will change by itself. */
export function isUnsettled(forms: DeviceForms | null | undefined): boolean {
  if (forms === null || forms === undefined) return false
  return !forms.changeable || forms.waiting.length > 0 || pickNotInForce(forms) !== null
}

/**
 * Whether asking for the form in force again gives back what is left. On a container it also stores
 * "container" as the operator's pick, so it is not offered while another form is the pick.
 */
export function canGiveBack(forms: DeviceForms): boolean {
  if (!forms.changeable || (forms.left.length === 0 && forms.waiting.length === 0)) return false
  return forms.current !== CONTAINER_FORM_KEY || pickNotInForce(forms) === null
}

/** Giving back also ends the automatic choice: the container in force becomes the operator's pick. */
export function givingBackFixesChoice(forms: DeviceForms): boolean {
  return forms.current === CONTAINER_FORM_KEY && forms.choice === null
}
