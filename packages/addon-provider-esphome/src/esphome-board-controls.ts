/**
 * What a board is made of, as far as its form goes (planning#1462): its controls, one form each, and
 * whatever else makes it more than a single control.
 *
 * A control is a switch, light or cover the firmware lists as a main entity. An entity of category
 * `config` (a status LED switch), a button, a number, a select, an event and a sensor are not: they
 * stay children in every form.
 */
import {
  automaticControlFold,
  type ContainerControl,
  type ContainerControlRules,
  type ContainerFoldDeclaration,
  coverAsksBeforeMoving,
  DeviceRole,
  isWayIn,
  normaliseMac,
  sameControls,
} from '@dominevo/types'
import { z } from 'zod'
import { espChildSchema } from './devices/esp-child-config.js'
import { childConfigFor, deviceTypeOf } from './esphome-child-spec.js'
import { type ChildKind, type ChildPlan, isExposed, planBoard } from './esphome-entity-spec.js'
import { type IrServicesSetting, planIrServices } from './esphome-ir-plan.js'
import type { EspLink } from './esphome-link.js'

/** One control, persisted on the board: once the board becomes it, no child row describes it. */
export const espControlSchema = z.object({
  /** The child key. The entity id at first; it stays when the board follows a renamed entity. */
  key: z.string().min(1),
  name: z.string(),
  /** The role the operator gave the child. */
  role: z.enum(DeviceRole).optional(),
  /** The name or the room the operator gave the child says a way in (`isWayIn`). */
  wayIn: z.literal(true).optional(),
  /** The config of the child, which is also what the board drives in this form. */
  child: espChildSchema,
})

/**
 * The version of the rule that reads a board's parts. A record of an older one lacks what the rule looks
 * at today, so it says nothing of the form the board takes by itself until the board is read again.
 * Raise it when {@link readBoardParts} learns to see something new.
 */
export const PARTS_RULE = 2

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

/** What the way-in rule looks at, of a control or of anything else a command is sent to. */
export type WayInSubject = Pick<EspControl, 'name' | 'role' | 'wayIn'> & {
  readonly child: Pick<EspControl['child'], 'kind' | 'deviceClass'>
}

/** A light opens nothing, whatever its board is called. */
const mayOpen = ({ child }: WayInSubject): boolean => child.kind !== 'light'

/**
 * A garage, a gate or a door, by its class, by the role the operator gave it or by any name it has: a
 * gate is as often a plain relay called "Gate". A light opens nothing.
 */
export function opensAWayIn(control: WayInSubject): boolean {
  if (!mayOpen(control)) return false
  const { child, role, name, wayIn } = control
  return (
    wayIn === true ||
    isWayIn(name) ||
    [role, classRoleOf(child)].some((r) => r !== undefined && coverAsksBeforeMoving(r))
  )
}

/** Through the schema, so a stored config and a fresh one spell their fields in one order. */
const childText = (control: EspControl): string =>
  JSON.stringify(espChildSchema.parse(control.child))

export const ESP_CONTROLS: ContainerControlRules<EspControl> = {
  typeOf: (control) => deviceTypeOf(control.child.kind),
  same: (a, b) =>
    a.name === b.name && a.role === b.role && a.wayIn === b.wayIn && childText(a) === childText(b),
  foldsByItself: (control) => !opensAWayIn(control),
}

export function sameParts(a: EspBoardParts, b: EspBoardParts): boolean {
  return (
    sameControls(a.controls, b.controls, ESP_CONTROLS.same) &&
    a.otherMainParts.join() === b.otherMainParts.join()
  )
}

/**
 * The form a board of these parts takes without being asked, or null. `boardWayIn`: the name the
 * operator gave the board says a way in, as the control's own name may.
 */
export function boardFold(
  parts: EspBoardParts,
  boardWayIn: boolean,
): ContainerFoldDeclaration | null {
  if (parts.otherMainParts.length > 0) return null
  if (boardWayIn && parts.controls.some(mayOpen)) return null
  return automaticControlFold(parts.controls, ESP_CONTROLS)
}

/** The MAC address in one spelling, or null when the board tells none. */
export function knownMac(raw: string | undefined): string | null {
  const mac = normaliseMac(raw ?? '')
  return mac.ok ? mac.value : null
}

const SENSOR_KINDS: ReadonlySet<ChildKind> = new Set<ChildKind>([
  'numeric-sensor',
  'enum-sensor',
  'contact',
  'flood',
  'smoke',
  'motion',
  'binary',
])

function isControl(plan: ChildPlan): boolean {
  return (
    (plan.kind === 'switch' || plan.kind === 'light' || plan.kind === 'cover') &&
    plan.entity?.category === 'none'
  )
}

/** `key`, or the first of `key-2`, `key-3`, ... that nothing else has. */
function freeKey(key: string, taken: ReadonlySet<string>): string {
  if (!taken.has(key)) return key
  let at = 2
  while (taken.has(`${key}-${at}`)) at += 1
  return `${key}-${at}`
}

/**
 * The child key of each listed entity. A control keeps its stored key, also when its entity was
 * renamed since; so a new entity may have the id that is still the key of another control, and gets a
 * key of its own. The key of the control the board became is never given to another entity.
 */
export function childKeys(
  link: EspLink,
  stored: readonly EspControl[],
  absorbedKey: string | null,
): ReadonlyMap<string, string> {
  const plans = planBoard(link.entities())
  const ids = new Set(plans.flatMap(({ entity }) => (entity === undefined ? [] : [entity.id])))
  const known = stored.flatMap(({ key, child }): readonly (readonly [string, string])[] =>
    child.entityId !== undefined && ids.has(child.entityId) ? [[child.entityId, key]] : [],
  )
  const keys = new Map(known)
  const claimed = new Set([
    ...known.map(([, key]) => key),
    ...(absorbedKey === null ? [] : [absorbedKey]),
  ])
  for (const id of ids) {
    if (keys.has(id)) continue
    // A made-up key is never the id of an entity that is on the list as well.
    const key = claimed.has(id) ? freeKey(id, new Set([...claimed, ...ids])) : id
    keys.set(id, key)
    claimed.add(key)
  }
  return keys
}

/** The live controls, each under its key and with what its stored record says of its child. */
function liveControls({
  link,
  brokerId,
  stored,
  absorbedKey,
}: EspBoardReading): readonly EspControl[] {
  const byEntity = new Map(stored.map((control) => [control.child.entityId, control]))
  const keys = childKeys(link, stored, absorbedKey)
  const byKey = new Map<string, EspControl>()
  for (const plan of planBoard(link.entities()).filter(isControl)) {
    const key = keys.get(plan.key) ?? plan.key
    // A list the board answered twice holds the same control twice.
    if (byKey.has(key)) continue
    byKey.set(key, {
      key,
      name: plan.name,
      ...ofChild(byEntity.get(plan.entity?.id)),
      child: childConfigFor(plan, brokerId),
    })
  }
  return [...byKey.values()]
}

/** What a control has from its child, not from the board. */
function ofChild(control: EspControl | undefined): Pick<EspControl, 'role' | 'wayIn'> {
  return {
    ...(control?.role !== undefined ? { role: control.role } : {}),
    ...(control?.wayIn !== undefined ? { wayIn: control.wayIn } : {}),
  }
}

/**
 * The controls of a board that became `absorbedKey`, when the entity behind it is no longer listed.
 * An entity id comes from the entity's name, so a rename reads as one control lost and one gained:
 * exactly one of each, of the same kind and class, is the same control under a new name. That holds for
 * one and the same board only (`sameBoard`): another one at this address has a control of its own there.
 * Anything else is not guessed: the record stays and the board says it is unavailable.
 */
function followAbsorbed(
  stored: readonly EspControl[],
  live: readonly EspControl[],
  absorbedKey: string,
  sameBoard: boolean,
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
  const renamed = sameBoard && lost.length === 1 && gained.length === 1 ? gained[0] : undefined
  if (renamed === undefined) return [absorbed, ...live]
  return live.map((control) =>
    control === renamed
      ? {
          ...control,
          key: absorbed.key,
          ...ofChild(absorbed),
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
  /** The board that answers is, by its MAC address, the one the stored controls were read from. */
  readonly sameBoard: boolean
}

/**
 * What the other children say about the board. A button that opens a way in makes it an entry panel, and
 * its one switch only a part of that. A light on a board that measures something is its status light: a
 * power meter does not count, a dimmer has one too. A relay on a board whose firmware calls it a gate is
 * that gate.
 */
function saidByTheRest(link: EspLink, controls: readonly EspControl[]): readonly string[] {
  const rest = planBoard(link.entities()).filter((plan) => !isControl(plan))
  const measures = rest.some(
    ({ kind, entity }) => SENSOR_KINDS.has(kind) && entity?.category === 'none',
  )
  const { name, friendlyName } = link.info() ?? { name: '', friendlyName: '' }
  return [
    ...([name, friendlyName].some(isWayIn) && controls.some(mayOpen) ? ['way-in-name'] : []),
    ...rest.filter(({ kind, name }) => kind === 'button' && isWayIn(name)).map(({ key }) => key),
    ...(measures && controls.every(({ child }) => child.kind === 'light') ? ['measures'] : []),
  ]
}

/** What the connected board is made of now. The library lists a board whole, so one read is enough. */
export function readBoardParts(reading: EspBoardReading): EspBoardParts {
  const { link, irServices, stored, absorbedKey, sameBoard } = reading
  const live = liveControls(reading)
  return {
    controls: absorbedKey === null ? live : followAbsorbed(stored, live, absorbedKey, sameBoard),
    otherMainParts: [
      ...link.unmappedControls(),
      ...planIrServices(link.listServices(), irServices).map((plan) => `svc:${plan.name}`),
      ...(link.entities().some((entity) => entity.onSubDevice && isExposed(entity))
        ? ['sub-device']
        : []),
      ...saidByTheRest(link, live),
    ].toSorted(),
  }
}
