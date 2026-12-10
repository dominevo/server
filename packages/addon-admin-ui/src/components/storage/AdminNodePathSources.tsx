/**
 * Supplies the admin UI's folder source to every `node-path` settings field: a node's own disk over
 * `filesystem-browse`, which is admin-only. A signed-in user who is not an admin gets none, and the
 * field falls back to plain text entry.
 */
import { NodePathSourceProvider, useSystem } from '@dominevo/ui-library'
import { type ReactElement, type ReactNode, useCallback } from 'react'
import { useAuth } from '../../contexts/auth-context'
import { nodePathSource } from './node-path-source'

export function AdminNodePathSources({ children }: { readonly children: ReactNode }): ReactElement {
  const client = useSystem().trpcClient
  const isAdmin = useAuth().user?.isAdmin === true
  const sourceFor = useCallback(
    (nodeId: string) => (isAdmin ? nodePathSource(client, nodeId) : null),
    [client, isAdmin],
  )
  return <NodePathSourceProvider sourceFor={sourceFor}>{children}</NodePathSourceProvider>
}
