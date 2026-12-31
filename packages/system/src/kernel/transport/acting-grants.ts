/**
 * Which core blocks the shared automation host may act as, kept by the PARENT from what it sends
 * the host and what the host answers (D1339): the blocks of the apply now in flight, and those the
 * last answer named as running. A block id the host was never given is refused like any other
 * claim.
 */
import { AUTOMATION_HOST_RUNNER_ID, coreBlockIdFromAddonId } from '@dominevo/types/addon'
import type { CapCallInput } from './child-cap-protocol.js'

function stringsOf(value: unknown, key: string | null): readonly string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item: unknown) => {
    const found: unknown =
      key === null
        ? item
        : typeof item === 'object' && item !== null
          ? Reflect.get(item, key)
          : null
    return typeof found === 'string' ? [found] : []
  })
}

/** Whether this call is the one that tells the host what to run. */
export function isHostApply(childId: string, input: CapCallInput): boolean {
  return (
    childId === AUTOMATION_HOST_RUNNER_ID &&
    input.capName === 'automation-host' &&
    input.method === 'applyBlocks' &&
    input.callerAddonId === 'core-blocks'
  )
}

export class ActingGrants {
  private running: ReadonlySet<string> = new Set()
  private readonly inFlight = new Set<ReadonlySet<string>>()

  /** Run one apply: its blocks act while it is in flight (they start inside it). */
  async during(args: unknown, send: () => Promise<unknown>): Promise<unknown> {
    const blocks: unknown =
      typeof args === 'object' && args !== null ? Reflect.get(args, 'blocks') : null
    const requested: ReadonlySet<string> = new Set(stringsOf(blocks, 'id'))
    this.inFlight.add(requested)
    try {
      const answer = await send()
      if (typeof answer === 'object' && answer !== null && Reflect.get(answer, 'acted') === true) {
        this.running = new Set(stringsOf(Reflect.get(answer, 'runningBlockIds'), null))
      }
      return answer
    } catch (error: unknown) {
      // No answer: the host may be running every one of them.
      this.running = new Set([...this.running, ...requested])
      throw error
    } finally {
      this.inFlight.delete(requested)
    }
  }

  allows(actingAddonId: string): boolean {
    const blockId = coreBlockIdFromAddonId(actingAddonId)
    if (blockId === null) return false
    return this.running.has(blockId) || [...this.inFlight].some((set) => set.has(blockId))
  }

  /** The host process is gone: it runs nothing. */
  clear(): void {
    this.running = new Set()
  }
}
