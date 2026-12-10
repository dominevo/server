/**
 * Where a `node-path` field browses. The library draws the field; a host that can reach a node's
 * disk (the admin UI, over `filesystem-browse`) supplies the {@link PathSource} for a node. A host
 * that supplies none gets the field as plain text entry.
 *
 * `sourceFor` must be stable (memoised by the host): a view re-reads its source when it changes.
 */
import { type JSX, type ReactNode, useContext } from 'react'
import type { PathSource } from '../headless/path-browser-model'
import { createSharedContext } from '../lib/shared-context'

export type NodePathSourceFor = (nodeId: string) => PathSource | null

const NodePathSourceContext = createSharedContext<NodePathSourceFor | null>(
  'dominevo:node-path-source',
  null,
)

export function NodePathSourceProvider({
  sourceFor,
  children,
}: {
  readonly sourceFor: NodePathSourceFor
  readonly children: ReactNode
}): JSX.Element {
  return (
    <NodePathSourceContext.Provider value={sourceFor}>{children}</NodePathSourceContext.Provider>
  )
}

/** The source for a node, or null when the host supplies none. */
export function useNodePathSourceFor(): NodePathSourceFor | null {
  return useContext(NodePathSourceContext)
}
