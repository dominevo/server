/**
 * What a board is made of, as far as its form goes (planning#1462): its controls, one form each, and
 * whatever else makes it more than a single control.
 *
 * A control is a switch, light or cover the firmware lists as a main entity. An entity of category
 * `config` (a status LED switch), a button, a number, a select, an event and a sensor are not: they
 * stay children in every form.
 */
import {
  type ContainerControl,
  type ContainerControlRules,
  coverAsksBeforeMoving,
  DeviceRole,
  sameControls,
} from '@dominevo/types'
import { z } from 'zod'
import { espChildSchema } from './devices/esp-child-config.js'
import { childConfigFor, deviceTypeOf } from './esphome-child-spec.js'
import { type ChildPlan, isExposed, planBoard } from './esphome-entity-spec.js'
import { type IrServicesSetting, planIrServices } from './esphome-ir-plan.js'
import type { EspLink } from './esphome-link.js'

/** One control, persisted on the board: once the board becomes it, no child row describes it. */
export const espControlSchema = z.object({
  /** The child key. The entity id at first; it stays when the board follows a renamed entity. */
  key: z.string().min(1),
  name: z.string(),
  /** The role the operator gave the child. */
  role: z.enum(DeviceRole).optional(),
  /** The config of the child, which is also what the board drives in this form. */
  child: espChildSchema,
})

export type EspControl = z.infer<typeof espControlSchema> & ContainerControl

export interface EspBoardParts {
  readonly controls: readonly EspControl[]
  /** Why the board is more than its controls; with one of these it never folds by itself. */
  readonly otherMainParts: readonly string[]
}

/** The role a cover's own device class stands for, when moving it opens a way in. */
const GUARDED_CLASS_ROLE: Readonly<Record<string, DeviceRole>> = {
  garage: DeviceRole.CoverGarage,
  gate: DeviceRole.CoverGate,
  door: DeviceRole.CoverDoor,
}

/** The role a device takes from its class: a garage, a gate or a door asks before it moves. */
export function classRoleOf(
  child: Pick<EspControl['child'], 'kind' | 'deviceClass'>,
): DeviceRole | undefined {
  return child.kind === 'cover' ? GUARDED_CLASS_ROLE[child.deviceClass ?? ''] : undefined
}

/** A garage, a gate or a door, by its class or by the role the operator gave it. */
function opensAWayIn({ child, role }: EspControl): boolean {
  if (child.kind !== 'cover') return false
  return [role, classRoleOf(child)].some((r) => r !== undefined && coverAsksBeforeMoving(r))
}

/** Through the schema, so a stored config and a fresh one spell their fields in one order. */
const childText = (control: EspControl): string =>
  JSON.stringify(espChildSchema.parse(control.child))

export const ESP_CONTROLS: ContainerControlRules<EspControl> = {
  typeOf: (control) => deviceTypeOf(control.child.kind),
  same: (a, b) => a.name === b.name && a.role === b.role && childText(a) === childText(b),
  foldsByItself: (control) => !opensAWayIn(control),
}

export function sameParts(a: EspBoardParts, b: EspBoardParts): boolean {
  return (
    sameControls(a.controls, b.controls, ESP_CONTROLS.same) &&
    a.otherMainParts.join() === b.otherMainParts.join()
  )
}

function isControl(plan: ChildPlan): boolean {
  return (
    (plan.kind === 'switch' || plan.kind === 'light' || plan.kind === 'cover') &&
    plan.entity?.category === 'none'
  )
}

/** The live controls, each under the key and role its stored record has. */
function liveControls(
  link: EspLink,
  brokerId: string,
  stored: readonly EspControl[],
): readonly EspControl[] {
  const byEntity = new Map(stored.map((control) => [control.child.entityId, control]))
  const byKey = new Map<string, EspControl>()
  for (const plan of planBoard(link.entities()).filter(isControl)) {
    const known = byEntity.get(plan.entity?.id)
    const key = known?.key ?? plan.key
    // A list the board answered twice holds the same control twice.
    if (byKey.has(key)) continue
    byKey.set(key, {
      key,
      name: plan.name,
      ...(known?.role !== undefined ? { role: known.role } : {}),
      child: childConfigFor(plan, brokerId),
    })
  }
  return [...byKey.values()]
}

/**
 * The controls of a board that became `absorbedKey`, when the entity behind it is no longer listed.
 * An entity id comes from the entity's name, so a rename reads as one control lost and one gained:
 * exactly one of each, of the same kind and class, is the same control under a new name. Anything
 * else is not guessed: the record stays and the board says it is unavailable.
 */
function followAbsorbed(
  stored: readonly EspControl[],
  live: readonly EspControl[],
  absorbedKey: string,
): readonly EspControl[] {
  const absorbed = stored.find((control) => control.key === absorbedKey)
  if (absorbed === undefined || live.some((control) => control.key === absorbedKey)) return live
  const alike = (control: EspControl): boolean =>
    control.child.kind === absorbed.child.kind &&
    control.child.deviceClass === absorbed.child.deviceClass
  const missingFrom =
    (others: readonly EspControl[]) =>
    (control: EspControl): boolean =>
      alike(control) && !others.some((other) => other.key === control.key)
  const lost = stored.filter(missingFrom(live))
  const gained = live.filter(missingFrom(stored))
  const renamed = lost.length === 1 && gained.length === 1 ? gained[0] : undefined
  if (renamed === undefined) return [absorbed, ...live]
  return live.map((control) =>
    control === renamed
      ? {
          ...control,
          key: absorbed.key,
          ...(absorbed.role !== undefined ? { role: absorbed.role } : {}),
        }
      : control,
  )
}

export interface EspBoardReading {
  readonly link: EspLink
  readonly brokerId: string
  readonly irServices: IrServicesSetting
  readonly stored: readonly EspControl[]
  /** The control the board became, or null while it is a container. */
  readonly absorbedKey: string | null
}

/** What the connected board is made of now. The library lists a board whole, so one read is enough. */
export function readBoardParts(reading: EspBoardReading): EspBoardParts {
  const { link, brokerId, irServices, stored, absorbedKey } = reading
  const live = liveControls(link, brokerId, stored)
  return {
    controls: absorbedKey === null ? live : followAbsorbed(stored, live, absorbedKey),
    otherMainParts: [
      ...link.unmappedControls(),
      ...planIrServices(link.listServices(), irServices).map((plan) => `svc:${plan.name}`),
      ...(link.entities().some((entity) => entity.onSubDevice && isExposed(entity))
        ? ['sub-device']
        : []),
    ].toSorted(),
  }
}
