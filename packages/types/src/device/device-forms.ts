/**
 * The forms a device can take (planning#1459).
 *
 * A container that wraps one control (a shutter board, a relay, a fan) can
 * either stay a container holding that control as a child, or BE the control:
 * the fold (planning#1204) absorbs the child into the parent. A provider lists
 * the forms its parent can take, and says which one its own rule picks
 * (`automatic`); the operator may pick another. The pick is the CHOICE, kept by
 * the core on the device and never changed by a register.
 *
 * A form is `{ key, type, label }`. `key` is the accessory `childKey` the
 * parent absorbs (`ContainerFoldDeclaration.primaryChildKey`), or
 * {@link CONTAINER_FORM_KEY} for "stay a container". This file is the one
 * vocabulary and the one resolution of a choice against a provider's list.
 */

import { z } from 'zod'
import { NonEmptyString, NonNegativeInt } from '../schema-parts.js'
import { CONTAINER_FORM_KEY, type ContainerFoldDeclaration } from './container-primary-child.js'
import { DeviceType } from './device-type.js'

export const DeviceFormSchema = z.object({
  /** The accessory `childKey` the parent absorbs, or {@link CONTAINER_FORM_KEY}. */
  key: NonEmptyString,
  /** The device type the parent becomes in this form. */
  type: z.enum(DeviceType),
  /** What the operator reads. */
  label: NonEmptyString,
})
export type DeviceForm = z.infer<typeof DeviceFormSchema>

/** What a provider sends with every register: the forms it can build and the one its own rule picks. */
export const DeviceFormsDeclarationSchema = z.object({
  /** The forms that absorb a child. The container form is the core's, never listed here. */
  forms: z.array(DeviceFormSchema).readonly(),
  /** The key the provider's own rule resolves to now: a listed key, or {@link CONTAINER_FORM_KEY}. */
  automatic: NonEmptyString,
})
export type DeviceFormsDeclaration = z.infer<typeof DeviceFormsDeclarationSchema>

/**
 * Why a reference stays on the device that goes back to a container (planning#1462). `merged`: the
 * fold joined it with one the device already had. `shared`: the same thing already named the device
 * before the fold. `own`: it was made since the fold, or was never the child's. `unrecorded`: the
 * fold kept no record of what it moved, so nothing can be told apart. `cannot-move`: it is the
 * child's, and it did not move (`cause` says why); it is tried again when the form is picked again.
 */
export const DEVICE_FORM_STAY_REASONS = [
  'merged',
  'shared',
  'own',
  'unrecorded',
  'cannot-move',
] as const

/**
 * What a thing left on the device may do once the device is something else. `may-stop`: it names a
 * control the device no longer has. `other-control`: it acts on the control the device becomes.
 */
export const DEVICE_FORM_STAY_RISKS = ['may-stop', 'other-control'] as const

/**
 * Why one thing did not move. `owner-refused` and `owner-failed` carry the owner's own words in
 * `detail`. `noted-before`: stored by a version of the hub whose reasons this one does not read.
 */
export const DEVICE_FORM_CAUSE_CODES = [
  'owner-not-ready',
  'owner-failed',
  'owner-outdated',
  'owner-refused',
  'owner-removed',
  'part-gone',
  'in-use',
  'noted-before',
] as const

/**
 * Why a change of form is refused, or what it waits for. The hub says a code and what it is about;
 * the page has the sentence, in the language of the reader.
 */
export const DEVICE_FORM_REASON_CODES = [
  'state-changed',
  'confirm-first',
  'confirm-lost',
  'under-way',
  'part-given-back',
  'giving-back',
  'keeps-trying',
  'device-missing',
  'device-offline',
  'integration-stopped',
  'no-forms',
  'form-unknown',
  'same-form',
  'fold-unavailable',
  'part-missing',
  'part-not-created',
  'part-has-parts',
  'reload-failed',
  'choice-changed',
  'fold-incomplete',
  'settings-unknown',
  'settings-held',
  'thing-not-taken',
  'thing-stays',
  'owner-not-ready',
  'owner-failed',
  'owner-outdated',
  'owner-unread',
  'noted-before',
] as const

/** Stands for the settings an integration keeps on a device, when not even their names could be read. */
export const ALL_DEVICE_SETTINGS = '*settings'

export const DeviceFormThingSchema = z.object({
  kind: z.string(),
  owner: z.string(),
  refId: z.string(),
  label: z.string(),
})
export type DeviceFormThing = z.infer<typeof DeviceFormThingSchema>

/**
 * What is the part's own and goes with it when the device takes its place, beside what names it
 * (`DEVICE_REFERENCE_KINDS`): its tags, the name templates use for it, how its values are shown.
 */
export const DEVICE_FORM_OWN_KINDS = ['tag', 'alias', 'display'] as const

/** Free words of an addon or an integration, as they came. Never a sentence of the hub. */
const DetailSchema = z.string().optional()

export const DeviceFormCauseSchema = z.object({
  code: z.enum(DEVICE_FORM_CAUSE_CODES),
  /** The addon it is about, by id: the page shows its name. */
  owner: z.string().optional(),
  detail: DetailSchema,
})
export type DeviceFormCause = z.infer<typeof DeviceFormCauseSchema>

export const DeviceFormReasonSchema = z.object({
  code: z.enum(DEVICE_FORM_REASON_CODES),
  /** The addon it is about, by id: the page shows its name. */
  owner: z.string().optional(),
  /** The name of the part it is about. */
  part: z.string().optional(),
  /** The thing that does not move. */
  thing: DeviceFormThingSchema.optional(),
  /** Why `thing` does not move. */
  cause: DeviceFormCauseSchema.optional(),
  detail: DetailSchema,
})
export type DeviceFormReason = z.infer<typeof DeviceFormReasonSchema>

export const DeviceFormStaySchema = DeviceFormThingSchema.extend({
  reason: z.enum(DEVICE_FORM_STAY_REASONS),
  /** `null` for a thing that only lists the device (a link, a dashboard). */
  risk: z.enum(DEVICE_FORM_STAY_RISKS).nullable(),
  /** Why it did not move, for `cannot-move`. */
  cause: DeviceFormCauseSchema.nullable(),
})
export type DeviceFormStay = z.infer<typeof DeviceFormStaySchema>

/** What `resync.getForms` answers for one device. */
export const DeviceFormsSchema = z.object({
  /** Every form, the container form included. */
  forms: z.array(DeviceFormSchema).readonly(),
  automatic: z.string(),
  /** The form the device is in now. */
  current: z.string(),
  /** What the operator picked; `null` is automatic. */
  choice: z.string().nullable(),
  /** `false` while a change of form is under way. */
  changeable: z.boolean(),
  /** Why the device cannot change form; empty while it can. */
  reasons: z.array(DeviceFormReasonSchema).readonly(),
  /**
   * What a form that was not taken still waits for, to give back what it had moved; empty when
   * nothing. It does not keep the form from changing: picking that form again ends the wait.
   */
  waiting: z.array(DeviceFormReasonSchema).readonly(),
  /**
   * What earlier changes left on the device although it belongs to one of its children. Picking the
   * form the device is in tries to give it back.
   */
  left: z.array(DeviceFormStaySchema).readonly(),
})
export type DeviceForms = z.infer<typeof DeviceFormsSchema>

/** The forms of one device. */
export const GetDeviceFormsInputSchema = z.object({
  deviceId: NonNegativeInt,
})

/** Change the form of one device; `dryRun` judges it and changes nothing. */
export const SetDeviceFormInputSchema = z.object({
  deviceId: NonNegativeInt,
  /** The form to take: an accessory `childKey` a form lists, or `container`. */
  key: NonEmptyString,
  dryRun: z.boolean(),
  /**
   * The `stamp` of the dry run the operator confirmed. Required to apply a change that folds the
   * device or takes it back; anywhere else optional, and checked when given. `null`: the caller knows stamps and
   * has none to give. Absent: a caller that asks the hub directly, or an addon built before stamps,
   * which cannot pass on the one it received.
   */
  stamp: NonEmptyString.nullable().optional(),
})

/** The provider's forms plus the container form, which is always last and never the provider's to define. */
export function withContainerForm(forms: readonly DeviceForm[]): readonly DeviceForm[] {
  return [
    ...forms.filter((form) => form.key !== CONTAINER_FORM_KEY),
    { key: CONTAINER_FORM_KEY, type: DeviceType.Container, label: 'Container' },
  ]
}

/**
 * What a choice means against the forms a provider lists now.
 *
 * `unlisted` is a choice whose key the provider no longer lists: the caller folds
 * nothing and says so. It is never answered with another key.
 */
export type FoldChoiceResolution =
  | { readonly kind: 'automatic' }
  | { readonly kind: 'container' }
  | { readonly kind: 'fold'; readonly fold: ContainerFoldDeclaration }
  | { readonly kind: 'unlisted'; readonly key: string }

export function foldForChoice(
  forms: readonly DeviceForm[],
  choice: string | null | undefined,
): FoldChoiceResolution {
  if (choice === undefined || choice === null) return { kind: 'automatic' }
  if (choice === CONTAINER_FORM_KEY) return { kind: 'container' }
  const form = forms.find((candidate) => candidate.key === choice)
  if (form === undefined) return { kind: 'unlisted', key: choice }
  return { kind: 'fold', fold: { type: form.type, primaryChildKey: form.key } }
}
