import type { NodePlacementHealthEntry, NodePlacementIssue } from '@dominevo/types'

/** What the badge on a node shows, decided from the read alone. */
export type NodePlacementBadgeView =
  /** Still loading, or the node has no open issue: nothing is drawn. */
  | { readonly kind: 'hidden' }
  /** The read FAILED. Never drawn as healthy (a failed measurement is not zero). */
  | { readonly kind: 'unknown' }
  | { readonly kind: 'issues'; readonly issues: readonly NodePlacementIssue[] }

export interface PlacementQueryState {
  readonly data: readonly NodePlacementHealthEntry[] | null | undefined
  readonly isError: boolean
  readonly isLoading: boolean
}

/**
 * `null` data is the orchestrator saying its read failed; `[]` is the orchestrator
 * saying every node is healthy. A query that has not answered yet shows nothing.
 */
export function nodePlacementBadgeView(
  query: PlacementQueryState,
  nodeId: string,
): NodePlacementBadgeView {
  if (query.isError || query.data === null) return { kind: 'unknown' }
  if (query.isLoading || query.data === undefined) return { kind: 'hidden' }
  const entry = query.data.find((row) => row.nodeId === nodeId)
  if (entry === undefined || entry.issues.length === 0) return { kind: 'hidden' }
  return { kind: 'issues', issues: entry.issues }
}

/** An issue the node is currently serving (a window running) versus one that is retrying. */
export function isIssueExcluding(issue: NodePlacementIssue, now: number): boolean {
  return issue.excluded && (issue.until === null || issue.until > now)
}
