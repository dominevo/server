/**
 * Moving back what a fold took (planning#1462): the references recorded on the parent return to the
 * child, and nothing else the parent holds. Used by the way back of an applied fold and by a fold
 * that was withdrawn after its re-point.
 */
import {
  type ContainerFoldRepointed,
  type ContainerFoldRepointedReference,
  type DeviceRepointedReference,
  type DeviceRepointInput,
  type DeviceUse,
  errMsg,
  type RepointReferenceKey,
  refIdFor,
} from '@dominevo/types'
import {
  type ContainerFoldDeps,
  OWNER_FAILED,
  OWNER_NOT_READY,
  REPOINT_REQUIRED,
} from './container-fold-refusals.js'
import { DEVICE_MANAGER_REPOINT_OWNER } from './device-repoint.js'
import { type LeftReference, sameKey } from './form-change.js'

export interface MoveBackInput {
  readonly parentId: number
  /** The child: created again, or the id it HAD while it does not exist (a dry run). */
  readonly childId: number
  /** What to move, and the device id it was recorded under. */
  readonly refs: readonly (RepointReferenceKey & { readonly label: string })[]
  readonly recordedFor: number
  /** The integration whose per-device settings go along, made for the form the device leaves. */
  readonly settingsOf: string | null
  readonly dryRun: boolean
  /** The identity the child will be created with, for a dry run before it exists. */
  readonly targetIdentity?: DeviceRepointInput['targetIdentity']
}

export interface MoveBackResult {
  readonly moves: readonly DeviceRepointedReference[]
  /** Did not move although its owner answered. It may have to come up first: worth another try. */
  readonly immovable: readonly LeftReference[]
  /** Its owner is not installed any more: there is nobody to ask, and no point in trying again. */
  readonly ownerless: readonly LeftReference[]
  /** The references of the owners that could not answer. */
  readonly unanswered: readonly LeftReference[]
  /** The same owners, as refusals: what they hold is unknown, ask again. */
  readonly waiting: readonly string[]
}

/** What goes back: the child's own. A merged or shared reference is as much the parent's, so it stays. */
export function returnable(
  moved: ContainerFoldRepointed,
): readonly ContainerFoldRepointedReference[] {
  return moved.references.filter((ref) => ref.outcome !== 'merged' && ref.shared !== true)
}

const NOTHING: MoveBackResult = {
  moves: [],
  immovable: [],
  ownerless: [],
  unanswered: [],
  waiting: [],
}

const TOO_OLD = 'its owner cannot move back a single reference: update that addon'
const UNINSTALLED = 'the addon that holds it is not installed any more'

/** Stands for the settings an integration keeps on the device, when not even their names could be read. */
export const ALL_SETTINGS = '*settings'

type AskedReference = RepointReferenceKey & { readonly label: string }

/** One setting the device's own integration keeps on it, or all of them. */
export function isFormSetting(ref: RepointReferenceKey, integration: string): boolean {
  return ref.owner === integration && ref.kind === 'device-link'
}

/**
 * `refs` without the settings of the integration that the device does not hold any more: a setting
 * somebody removed is not left behind, so it holds nothing up. All are kept when the names of the
 * settings cannot be read: not known is not gone.
 */
export async function withoutGoneSettings<R extends RepointReferenceKey>(
  deps: ContainerFoldDeps,
  deviceId: number,
  integration: string,
  refs: readonly R[],
): Promise<readonly R[]> {
  if (!refs.some((ref) => isFormSetting(ref, integration))) return refs
  const held = await heldSettings(deps, deviceId, integration)
  return refs.filter((ref) => !isFormSetting(ref, integration) || stillHeld(ref, held))
}

function stillHeld(ref: RepointReferenceKey, held: readonly AskedReference[]): boolean {
  // Settings nobody could name, then or now, are there as long as the device may hold any.
  if (ref.refId === ALL_SETTINGS) return held.length > 0
  return held.some((setting) => setting.refId === ALL_SETTINGS || sameKey(setting, ref))
}

/** The settings the parent holds, by name. When the names cannot be read they are one unnamed thing, not nothing. */
async function heldSettings(
  deps: ContainerFoldDeps,
  parentId: number,
  owner: string,
): Promise<readonly AskedReference[]> {
  const base = { owner, kind: 'device-link' }
  try {
    const keys = await deps.settingKeys(parentId, owner)
    return keys.map((key) => ({ ...base, refId: key, label: `Setting ${key}` }))
  } catch (err: unknown) {
    const label = `The settings made for this form (their names could not be read: ${errMsg(err)})`
    return [{ ...base, refId: ALL_SETTINGS, label }]
  }
}

/** The references a call is about, as their owners name them for the parent. */
async function askedOf(
  deps: ContainerFoldDeps,
  input: MoveBackInput,
): Promise<readonly AskedReference[]> {
  const refs = input.refs
    .filter((ref) => ref.refId !== ALL_SETTINGS)
    .map(({ owner, kind, refId, label }) => ({
      owner,
      kind,
      refId: refIdFor(refId, input.recordedFor, input.parentId),
      label,
    }))
  const owner = input.settingsOf
  // Only an integration known to keep such settings owes an answer about them.
  if (owner === null || !REPOINT_REQUIRED.has(owner)) return refs
  // Read before anything moves: this is what a refusal leaves on the parent, whatever was recorded.
  const held = await heldSettings(deps, input.parentId, owner)
  const others = refs.filter(
    (ref) =>
      !held.some((setting) => sameKey(setting, ref)) &&
      (!isFormSetting(ref, owner) || stillHeld(ref, held)),
  )
  return [...others, ...held]
}

export async function moveBack(
  deps: ContainerFoldDeps,
  input: MoveBackInput,
): Promise<MoveBackResult> {
  const settingsOf =
    input.settingsOf ?? input.refs.find((ref) => ref.refId === ALL_SETTINGS)?.owner ?? null
  const asked = await askedOf(deps, { ...input, settingsOf })
  if (asked.length === 0 && settingsOf === null) return NOTHING
  const installed = await deps.installedAddons()
  const report = await deps.repoint({
    fromDeviceId: input.parentId,
    toDeviceId: input.childId,
    dryRun: input.dryRun,
    only: {
      refs: input.refs
        .filter((ref) => ref.refId !== ALL_SETTINGS)
        .map(({ owner, kind, refId }) => ({ owner, kind, refId })),
      recordedFor: input.recordedFor,
      ...(settingsOf === null ? {} : { settingsOf }),
    },
    ...(input.targetIdentity === undefined ? {} : { targetIdentity: input.targetIdentity }),
  })
  const waiting: string[] = []
  const unanswered: LeftReference[] = []
  const ownerless: LeftReference[] = []
  const immovable: LeftReference[] = report.references
    .filter((ref) => ref.outcome === 'cannot-repoint')
    .map(({ owner, kind, refId, label, detail }) => ({ owner, kind, refId, label, detail }))
  for (const owner of new Set(asked.map((ref) => ref.owner))) {
    const its = asked.filter((ref) => ref.owner === owner)
    const because = (detail: string): readonly LeftReference[] =>
      its.map((ref) => ({ ...ref, detail }))
    const answer = report.providers.find((p) => p.addonId === owner)
    if (answer === undefined) {
      if (installed.has(owner) || owner === DEVICE_MANAGER_REPOINT_OWNER) {
        const why = 'it is installed but has not registered its device-removal-hook yet'
        waiting.push(`${OWNER_NOT_READY}:${owner}: ${why}`)
        unanswered.push(...because(`${owner} did not answer: ${why}`))
      } else ownerless.push(...because(UNINSTALLED))
      continue
    }
    if (answer.read === 'failed') {
      const why = answer.error ?? 'it failed'
      waiting.push(`${OWNER_FAILED}:${owner} could not answer: ${why}`)
      unanswered.push(...because(`${owner} could not answer: ${why}`))
    }
    if (answer.read === 'not-implemented') immovable.push(...because(TOO_OLD))
  }
  return {
    moves: report.references.filter((ref) => ref.outcome !== 'cannot-repoint'),
    immovable,
    ownerless,
    unanswered,
    waiting,
  }
}

/** The owners among `owners` whose use of a device could not be read, as refusals. */
export function unreadUse(use: DeviceUse, owners: ReadonlySet<string>): readonly string[] {
  return use.providers
    .filter((p) => p.read === 'failed' && owners.has(p.addonId))
    .map((p) => `${OWNER_FAILED}:${p.addonId} could not answer: ${p.error ?? 'it failed'}`)
}
