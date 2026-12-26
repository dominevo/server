/**
 * Which forwarded core calls were already reported (planning#1559). The report is a census: each
 * `(node, addon, path)` is said once per process. A node picks the addon id it states, so what is
 * remembered is bounded per node and in nodes; past a bound that node gets one last line.
 */
export const FORWARD_OBSERVATIONS_PER_NODE = 400
export const FORWARD_OBSERVED_NODES = 64

/** `new`: report it. `full`: say once that no more will be reported. `seen`: say nothing. */
export type ForwardObservation = 'new' | 'seen' | 'full'

interface NodeObservations {
  readonly calls: ReadonlySet<string>
  readonly full: boolean
}

export class ForwardObservations {
  private readonly nodes = new Map<string, NodeObservations>()

  note(nodeId: string, addonId: string, path: string): ForwardObservation {
    const known = this.nodes.get(nodeId)
    if (known === undefined && this.nodes.size >= FORWARD_OBSERVED_NODES) return 'seen'
    const calls = known?.calls ?? new Set<string>()
    const call = `${addonId}\0${path}`
    if (known?.full === true || calls.has(call)) return 'seen'
    if (calls.size >= FORWARD_OBSERVATIONS_PER_NODE) {
      this.nodes.set(nodeId, { calls, full: true })
      return 'full'
    }
    this.nodes.set(nodeId, { calls: new Set([...calls, call]), full: false })
    return 'new'
  }
}
