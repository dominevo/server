/**
 * The controls a container is made of, and what follows from them (planning#1462): the forms its
 * operator may pick, and the one form it takes by itself. One rule for every provider that reads the
 * parts of a device from outside (Homematic actuators, ESPHome entities).
 *
 * The provider PERSISTS the controls on the container, read from the live device: once one of them
 * folds into the container its child is gone, and what the device is made of must still be known.
 * Buttons, settings and sensors are not controls: they stay children in every form.
 */
import type { ContainerFoldDeclaration } from './container-primary-child.js'
import type { DeviceForm } from './device-forms.js'
import type { DeviceType } from './device-type.js'

/** One control, as its provider persists it. */
export interface ContainerControl {
  /** The accessory `childKey` of the child that carries it: the fold's `primaryChildKey`. */
  readonly key: string
}

/** What a provider knows about its own controls. */
export interface ContainerControlRules<T extends ContainerControl> {
  /** The device type the container becomes in the form of this control. */
  readonly typeOf: (control: T) => DeviceType
  /** Two records of the same key describe the same control. */
  readonly same: (a: T, b: T) => boolean
  /** `false`: the operator may pick this form, the device never takes it by itself. */
  readonly foldsByItself?: (control: T) => boolean
}

/** Two lists hold the same controls, in any order. */
export function sameControls<T extends ContainerControl>(
  a: readonly T[],
  b: readonly T[],
  same: ContainerControlRules<T>['same'],
): boolean {
  if (a.length !== b.length) return false
  const byKey = new Map(b.map((control) => [control.key, control]))
  return a.every((control) => {
    const other = byKey.get(control.key)
    return other !== undefined && same(control, other)
  })
}

/**
 * The form a container takes by itself, or null: its ONLY control. The provider passes a set it holds
 * for certain; none (buttons or sensors only) and several stay a container.
 */
export function automaticControlFold<T extends ContainerControl>(
  controls: readonly T[],
  rules: ContainerControlRules<T>,
): ContainerFoldDeclaration | null {
  const only = controls.length === 1 ? controls[0] : undefined
  if (only === undefined || rules.foldsByItself?.(only) === false) return null
  return { type: rules.typeOf(only), primaryChildKey: only.key }
}

/** The forms the operator may pick: one per control. Several are told apart by `nameOf`. */
export function controlForms<T extends ContainerControl>(
  controls: readonly T[],
  typeOf: ContainerControlRules<T>['typeOf'],
  nameOf: (control: T) => string,
): readonly DeviceForm[] {
  return controls.map((control) => {
    const type = typeOf(control)
    const label = `${type.charAt(0).toUpperCase()}${type.slice(1)}`
    return {
      key: control.key,
      type,
      label: controls.length === 1 ? label : `${label}, ${nameOf(control)}`,
    }
  })
}
