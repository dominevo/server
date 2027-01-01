/**
 * A statistic helper saved as a bare `numeric-sensor` whose source says it is a
 * temperature or a humidity takes that output (planning#1804): the same block,
 * so the same device, name and room.
 *
 * References name a device, and no owner can move one of its FIELDS. So a
 * helper that anything else refers to keeps its number, and says why. A helper
 * whose references are not all known waits: an unread owner is never "unused".
 */
import {
  type Composition,
  compileHelper,
  composedDeviceStableId,
  COMPOSER_ADDON_ID,
  CompositionSchema,
  CORE_BLOCKS_ADDON_ID,
  deviceRemovalHookCapability,
  type CompositionSourceRef,
  type CoreBlock,
  coreBlockComposition,
  type DeviceReference,
  type DeviceUse,
  errMsg,
  type IScopedLogger,
  sameHelperBody,
} from '@dominevo/types'
import { compositionRepointFate } from './repoint-references.js'

const NUMBER_CAP = 'numeric-sensor'
const DEVICE_REMOVAL_HOOK = deviceRemovalHookCapability.name

/** References to the DEVICE that never read one of its values. */
const DEVICE_ONLY_KINDS: ReadonlySet<DeviceReference['kind']> = new Set([
  'access',
  'notification-mute',
])

export interface HelperReadingUpgradePorts {
  readonly blocks: () => readonly CoreBlock[]
  readonly deviceIdOf: (ref: CompositionSourceRef) => Promise<number | null>
  readonly deviceUse: (deviceId: number) => Promise<DeviceUse>
  /** Every installed addon that keeps device references: each one must answer. */
  readonly referenceOwners: () => Promise<readonly string[]>
  readonly save: (block: CoreBlock, composition: Composition) => Promise<void>
  readonly logger: IScopedLogger
}

/**
 * The composition a stored number helper becomes, or null when it stays: not a
 * statistic, not stored as a number, or its template still compiles a number.
 */
export function numberStatisticOutput(composition: Composition): Composition | null {
  const helper = composition.helper
  if (helper === undefined || helper.kind !== 'statistic') return null
  const [stored, ...rest] = composition.features
  if (stored === undefined || stored.kind !== 'fields' || stored.cap !== NUMBER_CAP) return null
  const compiled = compileHelper(helper)
  if (!compiled.ok) return null
  const [next] = compiled.composition.features
  const target = compiled.composition.target
  if (next === undefined || next.kind !== 'fields' || next.cap === NUMBER_CAP) return null
  if (target.kind !== 'new' || composition.target.kind !== 'new') return null
  const parsed = CompositionSchema.safeParse({
    ...composition,
    target: { ...composition.target, role: target.role },
    features: [next, ...rest],
  })
  if (!parsed.success || !sameHelperBody(parsed.data, compiled.composition)) return null
  return parsed.data
}

export class HelperReadingUpgrade {
  /** Blocks refused in this process: asked again at the next start. */
  private readonly refused = new Set<string>()
  private readonly waiting = new Set<string>()

  constructor(private readonly ports: HelperReadingUpgradePorts) {}

  /** One pass. `pending` counts the helpers that could not be judged yet. */
  async run(): Promise<{ readonly pending: number }> {
    let pending = 0
    for (const block of this.ports.blocks()) {
      if (this.refused.has(block.id)) continue
      const composition = coreBlockComposition(block)
      const next = composition === null ? null : numberStatisticOutput(composition)
      if (next === null) continue
      try {
        if (!(await this.convert(block, next))) pending += 1
      } catch (err: unknown) {
        pending += 1
        this.wait(block.id, null, errMsg(err))
      }
    }
    return { pending }
  }

  /** False when the block could not be judged and has to be asked again. */
  private async convert(block: CoreBlock, next: Composition): Promise<boolean> {
    const own = { addonId: COMPOSER_ADDON_ID, stableId: composedDeviceStableId(block.id) }
    const deviceId = await this.ports.deviceIdOf(own)
    if (deviceId === null) {
      this.wait(block.id, null, 'its device is not listed')
      return false
    }
    const owners = await this.ports.referenceOwners()
    const use = await this.ports.deviceUse(deviceId)
    const answered = new Set(use.providers.filter((p) => p.read !== 'failed').map((p) => p.addonId))
    const unread = [
      ...new Set([
        ...owners.filter((owner) => !answered.has(owner)),
        ...use.providers.filter((p) => p.read === 'failed').map((p) => p.addonId),
      ]),
    ]
    if (unread.length > 0) {
      this.wait(block.id, deviceId, `not every reference owner answered: ${unread.join(', ')}`)
      return false
    }
    const holders = [
      ...use.references
        .filter((ref) => !DEVICE_ONLY_KINDS.has(ref.kind))
        .filter((ref) => !(ref.owner === CORE_BLOCKS_ADDON_ID && ref.refId === block.id))
        .map((ref) => `${ref.kind} "${ref.label}"`),
      ...this.readers(block.id, own),
    ]
    if (holders.length > 0) {
      this.refused.add(block.id)
      this.ports.logger.warn(
        'helper keeps its numeric reading: something refers to its device and cannot be moved to the new field',
        { tags: { deviceId }, meta: { blockId: block.id, holders } },
      )
      return true
    }
    await this.ports.save(block, next)
    this.ports.logger.info('helper converted to a reading sensor', {
      tags: { deviceId },
      meta: {
        blockId: block.id,
        role: next.target.kind === 'new' ? next.target.role : undefined,
      },
    })
    return true
  }

  /** The other stored compositions that name this helper's device. */
  private readers(blockId: string, own: CompositionSourceRef): readonly string[] {
    return this.ports.blocks().flatMap((other) => {
      const composition = other.id === blockId ? null : coreBlockComposition(other)
      if (composition === null) return []
      const fate = compositionRepointFate(composition, own, own)
      return fate.kind === 'untouched' ? [] : [`composition "${other.name}"`]
    })
  }

  private wait(blockId: string, deviceId: number | null, reason: string): void {
    if (this.waiting.has(blockId)) return
    this.waiting.add(blockId)
    this.ports.logger.info('helper conversion waits', {
      ...(deviceId === null ? {} : { tags: { deviceId } }),
      meta: { blockId, reason },
    })
  }
}

/** How long after start, and between passes while something still waits. */
export const HELPER_UPGRADE_INTERVAL_MS = 60_000

/**
 * Pass after pass until every helper is judged. The first one waits: reference
 * owners in forked addons answer only once the boot is over. Returns the stop.
 */
export function armHelperReadingUpgrade(
  upgrade: HelperReadingUpgrade,
  logger: IScopedLogger,
  intervalMs: number = HELPER_UPGRADE_INTERVAL_MS,
): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const schedule = (): void => {
    timer = setTimeout(() => {
      void upgrade
        .run()
        .then(({ pending }) => {
          if (!stopped && pending > 0) schedule()
        })
        .catch((err: unknown) => {
          logger.warn('helper conversion pass failed', { meta: { error: errMsg(err) } })
          if (!stopped) schedule()
        })
    }, intervalMs)
    timer.unref?.()
  }
  schedule()
  return () => {
    stopped = true
    if (timer !== null) clearTimeout(timer)
  }
}

/** Whether an installed addon's manifest says it keeps device references. */
export function keepsDeviceReferences(capabilities: readonly unknown[] | undefined): boolean {
  return (capabilities ?? []).some(
    (entry) =>
      entry === DEVICE_REMOVAL_HOOK ||
      (typeof entry === 'object' &&
        entry !== null &&
        'name' in entry &&
        entry.name === DEVICE_REMOVAL_HOOK),
  )
}
