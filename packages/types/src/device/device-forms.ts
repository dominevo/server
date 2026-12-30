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
 * child's, and it did not move (`detail` says why); it is tried again when the form is picked again.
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

export const DeviceFormStaySchema = z.object({
  kind: z.string(),
  owner: z.string(),
  refId: z.string(),
  label: z.string(),
  reason: z.enum(DEVICE_FORM_STAY_REASONS),
  /** `null` for a thing that only lists the device (a link, a dashboard). */
  risk: z.enum(DEVICE_FORM_STAY_RISKS).nullable(),
  /** The risk in words. */
  warning: z.string().nullable(),
  /** Why it did not move, for `cannot-move`. */
  detail: z.string().nullable(),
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
  /** Why the device cannot change form; `null` while it can. */
  reason: z.string().nullable(),
  /**
   * What a form that was not taken still waits for, to give back what it had moved; `null` when
   * nothing. It does not keep the form from changing: picking that form again ends the wait.
   */
  waiting: z.string().nullable(),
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
