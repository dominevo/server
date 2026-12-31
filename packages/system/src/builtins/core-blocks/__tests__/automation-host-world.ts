/**
 * The fake world of the shared-host specs: the process plane and the host plane in one object, so
 * that every start is checked against the other plane, and both can be made slow, deaf or dead.
 */
import {
  AUTOMATION_HOST_RUNNER_ID,
  type AutomationHost,
  type AutomationHostApplyInput,
  type AutomationHostApplyResult,
  type AutomationHostPingResult,
  AutomationRecipeSchema,
  automationHostOf,
  builtinAutomationTemplate,
  type CoreBlock,
  codeFingerprint,
  generateAutomationBlock,
  instantiateAutomationTemplate,
  LINKED_TRIGGER_TEMPLATE_ID,
  linkedTriggerValues,
} from '@dominevo/types'
import { fakeAddonContext } from '@dominevo/types/testing'
import { AutomationRuntimes } from '../../automation-host/automation-runtimes.js'
import type { BlockAlert, BlockAlerts } from '../block-alerts.js'
import { blockIdFromAddonId } from '../block-package.js'
import {
  type AutomationHostPort,
  type BlockProcessHost,
  type BlockRunnerSnapshot,
  type BlockRunnerState,
  type BlockStoreView,
} from '../block-supervisor.js'
import { recordingLogger } from './fixtures.js'

const after = (ms: number): Promise<void> =>
  ms === 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms))

/** A promise of a host that never answers. */
const never = <T>(): Promise<T> => new Promise<T>(() => {})

export class MemoryStore implements BlockStoreView {
  private blocks: readonly CoreBlock[] = []

  set(blocks: readonly CoreBlock[]): void {
    this.blocks = blocks
  }
  patch(id: string, patch: Partial<CoreBlock>): void {
    this.blocks = this.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b))
  }
  /** A save by the operator: a new row, with a newer stamp. */
  save(id: string, patch: Partial<CoreBlock>): void {
    this.patch(id, { ...patch, updatedAt: (this.get(id)?.updatedAt ?? 0) + 1 })
  }
  list(): readonly CoreBlock[] {
    return this.blocks.toSorted((a, b) => a.name.localeCompare(b.name))
  }
  get(id: string): CoreBlock | null {
    return this.blocks.find((b) => b.id === id) ?? null
  }
  unreadableCompositions(): readonly [] {
    return []
  }
  async setStatus(id: string, status: CoreBlock['status'], error?: string): Promise<void> {
    this.patch(id, { status, lastError: error })
  }
}

/** The process plane and the host plane, each start checked against the other. */
export class World implements BlockProcessHost, AutomationHostPort, BlockAlerts {
  readonly processes = new Set<string>()
  readonly inHost = new Set<string>()
  /** Every moment a block had two runtimes. */
  readonly doubled: string[] = []
  readonly events: string[] = []
  /** The same, with when each happened. */
  readonly timeline: { readonly at: number; readonly event: string }[] = []
  /** Blocks whose automation cannot start on the host. */
  readonly broken = new Set<string>()
  readonly applied: AutomationHostApplyInput[] = []
  hostState: BlockRunnerState = 'running'
  /** `lost`: the host did the work and the answer never came back. */
  answers: 'yes' | 'no' | 'lost' = 'yes'
  /** While true a spawn never ends. */
  spawnHangs = false
  /** How long a process start takes. */
  spawnMs = 0
  /** A blocked event loop: nothing is answered, and nothing runs. */
  frozen = false
  /** True: the process that replaces a frozen one is frozen too. */
  staysFrozen = false
  /** How long the host takes to answer anything. */
  hostDelayMs = 0
  /** `apply` is refused while `ping` still answers. */
  applyFails = false
  /** How long each of the next applies takes; then at once. */
  applyDelays: number[] = []
  /** True: the process that replaces one which does not take the automations does not either. */
  applyStaysBroken = false
  restarts = 0
  /** `$process.restart` fails; with `hostMissing`, there is no host runner at all. */
  restartFails = false
  hostMissing = false
  instance = 1
  readonly raised: BlockAlert[] = []
  readonly cleared: string[] = []
  private runtimes = this.freshRuntimes()
  /** Calls a deaf host never answers: they fail when its process ends, as on a closed channel. */
  private unanswered: ((error: Error) => void)[] = []

  private deaf<T>(): Promise<T> {
    return new Promise<T>((_resolve, reject) => void this.unanswered.push(reject))
  }

  private record(event: string): void {
    this.events.push(event)
    this.timeline.push({ at: Date.now(), event })
  }

  /**
   * The longest any block was without a runtime: from the moment one plane let it go to the moment
   * the other took it.
   */
  longestOutageMs(): number {
    const downSince = new Map<string, number>()
    let longest = 0
    for (const { at, event } of this.timeline) {
      const [what, id] = event.split(' ')
      if (id === undefined) continue
      if (what?.endsWith('-down')) downSince.set(id, at)
      const since = downSince.get(id)
      if (what?.endsWith('-up') && since !== undefined) {
        longest = Math.max(longest, at - since)
        downSince.delete(id)
      }
    }
    return longest
  }

  /** The most blocks that were without a runtime at the same moment. */
  mostDownAtOnce(): number {
    const down = new Set<string>()
    let most = 0
    for (const { event } of this.timeline) {
      const [what, id] = event.split(' ')
      if (id === undefined) continue
      if (what?.endsWith('-down')) down.add(id)
      else down.delete(id)
      most = Math.max(most, down.size)
    }
    return most
  }

  /** The host process died and came back: nothing is left in it. */
  restartHost(): void {
    this.instance += 1
    for (const reject of this.unanswered.splice(0)) reject(new Error('the process ended'))
    this.inHost.clear()
    this.runtimes = this.freshRuntimes()
  }

  async list(): Promise<readonly BlockRunnerSnapshot[]> {
    return [
      ...(this.hostMissing ? [] : [{ name: AUTOMATION_HOST_RUNNER_ID, state: this.hostState }]),
      ...[...this.processes].map((name): BlockRunnerSnapshot => ({ name, state: 'running' })),
    ]
  }

  async spawn(input: { runnerId: string }): Promise<void> {
    const id = blockIdFromAddonId(input.runnerId) ?? input.runnerId
    if (this.spawnHangs) return never()
    await after(this.spawnMs)
    if (this.inHost.has(id)) this.doubled.push(id)
    this.record(`process-up ${id}`)
    this.processes.add(input.runnerId)
  }

  async stop(runnerId: string): Promise<void> {
    if (this.processes.delete(runnerId)) {
      this.record(`process-down ${blockIdFromAddonId(runnerId)}`)
    }
  }

  async apply(input: AutomationHostApplyInput): Promise<AutomationHostApplyResult> {
    if (this.answers === 'no' || this.hostState !== 'running') throw new Error('not reachable')
    if (this.frozen) return this.deaf()
    await after(this.hostDelayMs)
    if (this.applyFails) throw new Error('refused')
    await after(this.applyDelays.shift() ?? 0)
    this.applied.push(input)
    const result = this.runtimes.apply(input)
    if (this.answers === 'lost') throw new Error('the answer was lost')
    return result
  }

  async ping(): Promise<AutomationHostPingResult> {
    if (this.answers === 'no' || this.hostState !== 'running') throw new Error('not reachable')
    if (this.frozen) return this.deaf()
    await after(this.hostDelayMs)
    return { instanceId: String(this.instance) }
  }

  async restart(): Promise<void> {
    if (this.restartFails) throw new Error('no such process')
    this.hostMissing = false
    this.restarts += 1
    this.record('host-restarted')
    this.frozen = this.staysFrozen
    if (!this.applyStaysBroken) {
      this.applyFails = false
      this.applyDelays = []
    }
    this.restartHost()
  }

  raise(alert: BlockAlert): void {
    this.raised.push(alert)
  }

  clear(runnerId: string): void {
    this.cleared.push(runnerId)
  }

  /** Where a block runs now: exactly one place, or nowhere. */
  where(id: string): 'host' | 'process' | 'both' | 'nowhere' {
    const inHost = this.inHost.has(id)
    const own = [...this.processes].some((name) => blockIdFromAddonId(name) === id)
    if (inHost && own) return 'both'
    if (inHost) return 'host'
    return own ? 'process' : 'nowhere'
  }

  private freshRuntimes(): AutomationRuntimes {
    const { logger } = recordingLogger()
    return new AutomationRuntimes({
      hostOf: (blockId) => automationHostOf(fakeAddonContext({ id: `core-block-${blockId}` })),
      run: (host: AutomationHost) => {
        const id = host.blockId ?? ''
        if (this.broken.has(id)) throw new Error('cannot start')
        if (this.processes.has(`core-block-${id}`)) this.doubled.push(id)
        this.record(`host-up ${id}`)
        this.inHost.add(id)
        return () => {
          this.record(`host-down ${id}`)
          this.inHost.delete(id)
        }
      },
      now: () => Date.now(),
      logger,
    })
  }
}

export const recipe = (extra: object = {}) =>
  AutomationRecipeSchema.parse({
    when: { kind: 'manual' },
    actions: [{ kind: 'wait', seconds: 60 }],
    ...extra,
  })

export function block(id: string, code: string, over: Partial<CoreBlock> = {}): CoreBlock {
  return {
    id,
    name: id,
    code,
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    createdBy: 'test',
    status: 'stopped',
    lastChangedAt: 1,
    ...over,
  }
}

/** As the store keeps one: the code the generator wrote, stamped with its fingerprint. */
export function automation(
  id: string,
  over: Partial<CoreBlock> = {},
  extra: object = {},
): CoreBlock {
  const code = generateAutomationBlock({ name: id, recipe: recipe(extra) })
  return block(id, code, { generatedHash: codeFingerprint(code), ...over })
}

export const script = (id: string, over: Partial<CoreBlock> = {}): CoreBlock =>
  block(id, `export default () => {} // ${id}`, over)

export function link(id: string): CoreBlock {
  const payload = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)?.payload
  if (payload === undefined) throw new Error('setup: linked-trigger is not shipped')
  const made = instantiateAutomationTemplate(
    LINKED_TRIGGER_TEMPLATE_ID,
    payload,
    linkedTriggerValues({
      targetDeviceId: 2,
      action: 'on',
      sources: [{ kind: 'device-fired', deviceId: 1 }],
    }),
  )
  if (!made.ok) throw new Error('setup: the instance does not expand')
  return block(id, generateAutomationBlock({ name: id, recipe: made.recipe }))
}
