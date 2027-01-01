/**
 * A statistic helper saved as a bare `numeric-sensor` whose source says it is a
 * temperature or a humidity takes that output (planning#1804): the same block,
 * so the same device, name and room.
 *
 * References name a device, and no owner can move one of its FIELDS. So a
 * helper that anything else refers to, or may refer to, keeps its number, and
 * says why. A helper whose references are not all known waits: an unread owner
 * is never "unused".
 */
import {
  type Composition,
  CompositionSchema,
  type CoreBlock,
  compileHelper,
  coreBlockComposition,
  deviceRemovalHookCapability,
  errMsg,
  type IScopedLogger,
  sameHelperBody,
} from '@dominevo/types'
import { type HelperReferencePorts, readHelperReferences } from './helper-references.js'

const NUMBER_CAP = 'numeric-sensor'
const DEVICE_REMOVAL_HOOK = deviceRemovalHookCapability.name

export interface HelperReadingUpgradePorts extends HelperReferencePorts {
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

interface Candidate {
  readonly block: CoreBlock
  readonly next: Composition
}

/**
 * `unread`: a reference owner did not answer for this helper. `unlisted`: its
 * device is not there yet. Both are asked again.
 */
type Verdict =
  | { readonly kind: 'judged' }
  | { readonly kind: 'unlisted' }
  | { readonly kind: 'unread'; readonly owners: readonly string[] }

export class HelperReadingUpgrade {
  /** Blocks refused in this process: asked again at the next start. */
  private readonly refused = new Set<string>()
  /** Blocks whose read an owner failed: the next pass starts with the others. */
  private readonly unanswered = new Set<string>()
  private readonly waiting = new Set<string>()
  /** The wait last warned about, so that a pass never says it again. */
  private warned: string | null = null

  constructor(private readonly ports: HelperReadingUpgradePorts) {}

  /**
   * One pass. `pending` counts the helpers that could not be judged yet; while
   * the stored blocks are not read, how many there are is not known, and it is 1.
   */
  async run(): Promise<{ readonly pending: number }> {
    const blocks = this.ports.blocks()
    if (blocks === null) {
      this.warnOnce('blocks', 'helper conversion waits: the stored blocks are not read yet', {})
      return { pending: 1 }
    }
    const candidates = this.candidates(blocks)
    if (candidates.length === 0) return { pending: 0 }
    let pending = candidates.length
    try {
      for (const candidate of candidates) {
        const verdict = await this.judge(candidate)
        if (verdict.kind === 'judged') pending -= 1
        if (verdict.kind !== 'unread') continue
        // One read that an owner did not answer is enough for this pass.
        this.unanswered.delete(candidate.block.id)
        this.unanswered.add(candidate.block.id)
        this.warnUnread(verdict.owners, pending)
        return { pending }
      }
      this.warned = null
    } catch (err: unknown) {
      const error = errMsg(err)
      this.warnOnce(error, 'helper conversion waits: a read or a write failed', {
        error,
        helpers: pending,
      })
    }
    return { pending }
  }

  /** Helpers an owner already failed on come last, the oldest failure first. */
  private candidates(blocks: readonly CoreBlock[]): readonly Candidate[] {
    const found = blocks.flatMap((block) => {
      if (this.refused.has(block.id)) return []
      const composition = coreBlockComposition(block)
      const next = composition === null ? null : numberStatisticOutput(composition)
      return next === null ? [] : [{ block, next }]
    })
    const failed = [...this.unanswered]
    return found.toSorted((a, b) => failed.indexOf(a.block.id) - failed.indexOf(b.block.id))
  }

  private async judge({ block, next }: Candidate): Promise<Verdict> {
    const references = await readHelperReferences(this.ports, block.id)
    if (references.kind === 'unlisted') {
      this.waitForDevice(block.id)
      return { kind: 'unlisted' }
    }
    if (references.kind === 'unread') return { kind: 'unread', owners: references.owners }
    const { deviceId, holders } = references
    if (holders.length > 0) {
      this.refused.add(block.id)
      this.ports.logger.warn(
        'helper keeps its numeric reading: its device is or may be used, and no owner can move a use to the new field',
        { tags: { deviceId }, meta: { blockId: block.id, holders } },
      )
      return { kind: 'judged' }
    }
    await this.ports.save(block, next)
    this.ports.logger.info('helper converted to a reading sensor', {
      tags: { deviceId },
      meta: {
        blockId: block.id,
        role: next.target.kind === 'new' ? next.target.role : undefined,
      },
    })
    return { kind: 'judged' }
  }

  private waitForDevice(blockId: string): void {
    if (this.waiting.has(blockId)) return
    this.waiting.add(blockId)
    this.ports.logger.info('helper conversion waits: its device is not listed', {
      meta: { blockId },
    })
  }

  private warnUnread(owners: readonly string[], helpers: number): void {
    const named = [...owners].toSorted()
    this.warnOnce(
      named.join(','),
      'helper conversion waits: an addon that keeps device references did not answer',
      { owners: named, helpers },
    )
  }

  private warnOnce(key: string, message: string, meta: Record<string, unknown>): void {
    if (this.warned === key) return
    this.warned = key
    this.ports.logger.warn(message, { meta })
  }
}

/**
 * The waits between passes while something still waits: 1, 5 and 30 minutes,
 * then hourly. An addon that is not running may stay so for weeks.
 */
export const HELPER_UPGRADE_DELAYS_MS: readonly number[] = [60_000, 300_000, 1_800_000, 3_600_000]

/**
 * Pass after pass until every helper is judged. The first one waits: reference
 * owners in forked addons answer only once the boot is over. Returns the stop.
 */
export function armHelperReadingUpgrade(
  upgrade: HelperReadingUpgrade,
  logger: IScopedLogger,
  delaysMs: readonly number[] = HELPER_UPGRADE_DELAYS_MS,
): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const schedule = (pass: number): void => {
    timer = setTimeout(
      () => {
        void upgrade
          .run()
          .then(({ pending }) => {
            if (!stopped && pending > 0) schedule(pass + 1)
          })
          .catch((err: unknown) => {
            logger.warn('helper conversion pass failed', { meta: { error: errMsg(err) } })
            if (!stopped) schedule(pass + 1)
          })
      },
      delaysMs[Math.min(pass, delaysMs.length - 1)],
    )
    timer.unref?.()
  }
  schedule(0)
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
