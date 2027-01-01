/**
 * Which package an agent serves an addon from, for the sweep of a superseded
 * package (D1342): the agent's answer to the question the hub's registry
 * answers with `servingPackageOf`.
 *
 * An addon the agent planned into a runner is served once that runner said it
 * started, on a connection that is still open. A spawn that returned is not
 * that, and a member whose spawn failed is served by nobody. An addon the agent
 * hosts in its own process is served while it is marked running.
 */
import { ChildServedAddons } from '../child-served-addons.js'
import type { ServedAddonsSource } from '../single-copy-cleanup-runner.js'

/** What this reads of an addon the agent loaded. */
export interface AgentLoadedAddon {
  readonly status: string
  readonly packageName?: string
}

/** The agent's spawn plan: the runner of an addon, and the addons of a runner. */
export interface AgentRunnerPlan {
  resolve(addonId: string): string
  addonsOf(runnerId: string): readonly string[]
}

export class AgentServedAddons implements ServedAddonsSource {
  private readonly served = new ChildServedAddons()
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly loaded: ReadonlyMap<string, AgentLoadedAddon>,
    private readonly plan: AgentRunnerPlan,
  ) {}

  /** A runner's register frame. `started` is absent on the frame it sends before its addons start. */
  childRegistered(
    childId: string,
    incarnation: number,
    started: readonly string[] | undefined,
  ): void {
    if (started === undefined) return
    if (!this.served.note(childId, incarnation, started)) return
    for (const listener of [...this.listeners]) listener()
  }

  childGone(childId: string, incarnation: number): void {
    this.served.forget(childId, incarnation)
  }

  servingPackageOf(addonId: string): string | null {
    const entry = this.loaded.get(addonId)
    if (entry === undefined || entry.status !== 'running') return null
    const packageName = entry.packageName ?? null
    const runnerId = this.plan.resolve(addonId)
    if (!this.plan.addonsOf(runnerId).includes(addonId)) return packageName
    return this.served.serves(runnerId, addonId) ? packageName : null
  }

  onAddonsServed(listener: () => void): void {
    this.listeners.add(listener)
  }
}
