/**
 * A node's disk as a `PathSource`, over the `filesystem-browse` capability. This is what the
 * storage-location form and every `node-path` settings field browse.
 *
 * The quick-suggestion roots are the REAL directories at `/` on the node (D115). They used to be the
 * node's `listAllowedRoots`, which are OS defaults: on the hub that meant offering an empty `/mnt`
 * plus two paths that do not exist, while the node's own recordings sat at `/recordings`. A node still
 * running a framework that confines browsing to those roots refuses `/`; the source then falls back
 * to the allowed roots, and keeps every later listing inside them.
 */
import type { PathListing, PathSource } from '@dominevo/ui-library'
import { derivePathChips } from './path-chips'

/** The part of the tRPC client the source reads; the real client satisfies it. */
export interface FilesystemBrowseClient {
  readonly filesystemBrowse: {
    readonly browse: {
      query(input: { nodeId: string; path: string }): Promise<PathListing>
    }
    readonly listAllowedRoots: {
      query(input: { nodeId: string }): Promise<readonly string[]>
    }
    readonly createDir: {
      mutate(input: { nodeId: string; path: string }): Promise<unknown>
    }
  }
}

export function nodePathSource(client: FilesystemBrowseClient, nodeId: string): PathSource {
  const browseRaw = (path: string): Promise<PathListing> =>
    client.filesystemBrowse.browse.query({ nodeId, path })
  // Set only when `/` was refused: the roots browsing is then confined to.
  let confinedTo: readonly string[] | null = null

  return {
    roots: async () => {
      const rootListing = await browseRaw('/').catch(() => null)
      if (rootListing) {
        confinedTo = null
        return derivePathChips(rootListing.entries)
      }
      const allowed = await client.filesystemBrowse.listAllowedRoots.query({ nodeId })
      confinedTo = allowed
      return allowed
    },
    browse: (path) => {
      if (confinedTo === null) return browseRaw(path)
      const inside = path !== '' && confinedTo.some((root) => path.startsWith(root))
      return browseRaw(inside ? path : (confinedTo[0] ?? ''))
    },
    createDir: async (path) => {
      await client.filesystemBrowse.createDir.mutate({ nodeId, path })
    },
  }
}
