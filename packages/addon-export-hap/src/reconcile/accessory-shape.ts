/**
 * The SHAPE of a HomeKit accessory: every input that decides what the accessory
 * advertises, reduced to one key.
 *
 * An accessory is built once and rebuilt only when its key moves. Until now the
 * key covered the device TYPE, its persisted FEATURES and the recording slot —
 * but the camera builder picks the HAP category and the Doorbell service from
 * the device's BINDINGS (`capNames.has('doorbell')`). A doorbell grafted by a
 * composition block binds after a hub boot built the accessory, the persisted
 * features already said `doorbell-button`, so the key never moved and the
 * accessory stayed a plain IP camera that dropped every ring (615, 2026-11).
 *
 * The rule this module carries: **whatever a mapper branches on is an input of
 * {@link accessoryShapeKey}, and the live accessory keeps the inputs it was BUILT
 * from**, so a later change of any of them — a cap bound or unbound, a role, a
 * rename — rebuilds it, and nothing else does.
 */
import { canonicalHash } from '@dominevo/types/node'
import { z } from 'zod'

import { RECORDABILITY_NONE, withRecordabilityToken } from '../hksv/recordability-token.js'
import { hapExportableCapNames } from '../mappers/builders/generic/cap-service-table.js'
import { SUPPORTED_MAPPER_KINDS, type MapperKind } from '../mappers/kind.js'

/**
 * Every binding a camera accessory branches on (`mappers/camera-accessory.ts`):
 * the category and Doorbell service, the intercom, HKSV motion + the motion
 * sensor, the PTZ switches, the battery service and the privacy switch.
 * A cap added there and not here is a shape the accessory never rebuilds into.
 */
export const CAMERA_SHAPE_CAPS: ReadonlySet<string> = new Set([
  'doorbell',
  'intercom',
  'motion-detection',
  'ptz',
  'ptz-autotrack',
  'battery',
  'privacy-mask',
])

/** A television is built from its media-player binding; its features carry the rest of the shape. */
export const TELEVISION_SHAPE_CAPS: ReadonlySet<string> = new Set(['media-player'])

/**
 * The structure of a television accessory beyond its inputs. Raise it when a build
 * change must reach a TV that is already paired: it moves the key, so the TV rebuilds
 * once and the HAP config number bumps (v2: the Television service is primary; v3: DisplayOrder and InputDeviceType).
 */
export const TELEVISION_STRUCTURE_VERSION = 3

/** What a mapper reports about the accessory it built — the inputs only the build saw. */
export interface MapperShapeReport {
  /** The bound caps the build branched on, already narrowed by {@link shapeCapsFor}. */
  readonly caps: readonly string[]
  /** The role the build read (generic accessories only; `null` for a camera). */
  readonly role: string | null
}

/**
 * Every input of an accessory's shape: `features` are the device's persisted ones,
 * `caps` the shape-relevant bound caps ({@link shapeCapsFor}), `role` is read by
 * generic accessories only, `name` is the accessory's HomeKit name (the bridge's
 * exposed name, else the device name).
 */
export const AccessoryShapeInputsSchema = z
  .object({
    kind: z.enum(SUPPORTED_MAPPER_KINDS),
    deviceType: z.string(),
    features: z.array(z.string()).readonly(),
    caps: z.array(z.string()).readonly(),
    role: z.string().nullable(),
    name: z.string(),
  })
  .readonly()
export type AccessoryShapeInputs = z.infer<typeof AccessoryShapeInputsSchema>

/**
 * A shape with its recording token: what one accessory was (or would be) built
 * from. `recordability` is `recordabilityTokenFor`'s answer; `null` = the
 * profiles were unreadable.
 */
export const AccessoryShapeSchema = z
  .object({
    inputs: AccessoryShapeInputsSchema,
    recordability: z.string().nullable(),
  })
  .readonly()
export type AccessoryShape = z.infer<typeof AccessoryShapeSchema>

/** What one live accessory was built from, with the key that shape had then. */
export interface BuiltAccessoryShape {
  readonly shape: AccessoryShape
  readonly key: string
}

/** The caps of `bound` that change a `kind` accessory's shape, sorted. */
export function shapeCapsFor(kind: MapperKind, bound: Iterable<string>): readonly string[] {
  const relevant =
    kind === 'camera'
      ? CAMERA_SHAPE_CAPS
      : kind === 'television'
        ? TELEVISION_SHAPE_CAPS
        : hapExportableCapNames()
  return [...new Set([...bound].filter((cap) => relevant.has(cap)))].toSorted()
}

/** Normalise the inputs: order and duplicates never move the key. */
export function normaliseShapeInputs(inputs: AccessoryShapeInputs): AccessoryShapeInputs {
  return {
    ...inputs,
    features: [...new Set(inputs.features)].toSorted(),
    caps: [...new Set(inputs.caps)].toSorted(),
  }
}

/**
 * The key of a shape. `persisted` is the key last advertised for the device:
 * an unreadable recording token is carried forward from it (see
 * `withRecordabilityToken`), never invented.
 */
export function accessoryShapeKey(shape: AccessoryShape, persisted?: string): string {
  return withRecordabilityToken({
    base: canonicalHash(
      shape.inputs.kind === 'television'
        ? { ...normaliseShapeInputs(shape.inputs), structure: TELEVISION_STRUCTURE_VERSION }
        : normaliseShapeInputs(shape.inputs),
    ),
    token: shape.recordability,
    persisted,
  })
}

/**
 * Which inputs differ between the shape an accessory was built from and the
 * shape it would be built from now, named for the log line (`caps +doorbell`,
 * `name`, …). Empty when only the key moved without a named input (never in
 * practice: every input is listed).
 */
export function describeShapeChange(built: AccessoryShape, current: AccessoryShape): string[] {
  const a = normaliseShapeInputs(built.inputs)
  const b = normaliseShapeInputs(current.inputs)
  const changes: string[] = []
  if (a.kind !== b.kind) changes.push(`kind ${a.kind}→${b.kind}`)
  if (a.deviceType !== b.deviceType) changes.push(`deviceType ${a.deviceType}→${b.deviceType}`)
  changes.push(...listDelta('features', a.features, b.features))
  changes.push(...listDelta('caps', a.caps, b.caps))
  if (a.role !== b.role) changes.push(`role ${a.role ?? 'none'}→${b.role ?? 'none'}`)
  if (a.name !== b.name) changes.push('name')
  if (current.recordability !== null && built.recordability !== current.recordability) {
    changes.push(`recordability ${built.recordability ?? 'unread'}→${current.recordability}`)
  }
  return changes
}

/**
 * How long a REMOVED shape input must stay gone before the accessory is rebuilt
 * without it. A cap grafted by a composition block vanishes at every hub or
 * composer restart and is back about 60 s later (615, planning#754); rebuilding
 * on the first sight took the Doorbell service off a paired accessory and put
 * it back a minute later. Twice the observed re-graft time.
 */
export const SHAPE_REMOVAL_CONFIRM_MS = 120_000

/**
 * How many confirmation windows a publish may be HELD for. A device with no
 * accessory in this process is not left unpublished for ever: when the last
 * window ends on a shape that is still unreadable or still moving, what is
 * readable is published.
 */
export const PUBLISH_HOLD_MAX_WINDOWS = 3

/** Which inputs {@link shapeRemovals} compares. */
export interface ShapeRemovalScope {
  /**
   * Whether the features take part in the key right now. They do not while the
   * device is unprobed (the built ones are carried forward), and a list that is
   * not compared has nothing removed from it.
   */
  readonly featuresCompared: boolean
  /**
   * No accessory is live: `built` is the one published before a restart. A live
   * accessory keeps its recording service while the profiles are unreadable; a
   * build made now would leave it out, so an unreadable slot is a removal here.
   */
  readonly unbuilt?: boolean
}

/**
 * The features, bound caps and recording slot the built accessory has and the
 * current shape lacks, named as {@link describeShapeChange} names them
 * (`caps -doorbell`, `recordability -rec:mid`). A rebuild on these TAKES
 * something off a paired accessory, so the reconcile confirms them with a second
 * read (D49); every other change applies at once.
 */
export function shapeRemovals(
  built: AccessoryShape,
  current: AccessoryShape,
  scope: ShapeRemovalScope,
): string[] {
  const a = normaliseShapeInputs(built.inputs)
  const b = normaliseShapeInputs(current.inputs)
  return [
    ...(scope.featuresCompared ? listRemoved('features', a.features, b.features) : []),
    ...listRemoved('caps', a.caps, b.caps),
    ...recordingRemoved(built.recordability, current.recordability, scope.unbuilt === true),
  ]
}

/** A recording slot the accessory had and the camera no longer offers (or, unbuilt, cannot say). */
function recordingRemoved(
  built: string | null,
  current: string | null,
  unbuilt: boolean,
): string[] {
  if (built === null || built === RECORDABILITY_NONE) return []
  const gone = current === RECORDABILITY_NONE || (unbuilt && current === null)
  return gone ? [`recordability -${built}`] : []
}

function listRemoved(label: string, from: readonly string[], to: readonly string[]): string[] {
  const removed = from.filter((x) => !to.includes(x)).map((x) => `-${x}`)
  return removed.length === 0 ? [] : [`${label} ${removed.join(',')}`]
}

function listDelta(label: string, from: readonly string[], to: readonly string[]): string[] {
  const added = to.filter((x) => !from.includes(x)).map((x) => `+${x}`)
  const removed = from.filter((x) => !to.includes(x)).map((x) => `-${x}`)
  const delta = [...added, ...removed]
  return delta.length === 0 ? [] : [`${label} ${delta.join(',')}`]
}
