/** The stable id of a node's own row: `matter:<brokerId>:<nodeId>`. */
export function matterNodeStableId(brokerId: string, nodeId: string): string {
  return `matter:${brokerId}:${nodeId}`
}

/**
 * Whether a persisted row is a NODE, not one of its endpoint children
 * (`<node stable id>-<endpointId>`). A node id is a decimal number, so only a child has a dash
 * after the last colon; a broker id may carry dashes of its own.
 */
export function isMatterNodeStableId(stableId: string): boolean {
  return /^matter:.+:\d+$/.test(stableId)
}
