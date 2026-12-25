/**
 * useRemoveNode — the one removal of a node, for the node sheet and the joined cards: it says first
 * that the device leaves Dominevo too, offers to force a refusal the server can be forced past, and
 * to try again when the node left the network but Dominevo still holds its device.
 */
import { useConfirm, useNotice } from '@dominevo/viewer-kit'
import type { MeshFeatures } from '@dominevo/types'
import type { MeshApi } from './mesh-client.js'
import { errorText } from './use-mesh.js'
import { useZ2mT } from './use-z2m-t.js'

export interface RemoveNodeDeps {
  readonly api: Pick<MeshApi, 'removeNode'>
  readonly networkId: string
  readonly features: Pick<MeshFeatures, 'supportsForceRemove'>
}
export interface RemovableNode {
  readonly nodeKey: string
  readonly label: string
}
export interface RemoveNodeOptions {
  readonly force: boolean
  readonly block: boolean
}

/** Resolves true once the node is off the network, its device deleted or not: read the list again. */
export type RemoveNode = (node: RemovableNode, options: RemoveNodeOptions) => Promise<boolean>

export function useRemoveNode({ api, networkId, features }: RemoveNodeDeps): RemoveNode {
  const t = useZ2mT()
  const confirm = useConfirm()
  const notice = useNotice()

  /** The node is off the network for good: only its Dominevo device is left to delete. */
  const finish = async (
    node: RemovableNode,
    options: RemoveNodeOptions,
    message: string,
  ): Promise<void> => {
    const again = await confirm({
      title: t('z2m.remove.notDeletedTitle'),
      message,
      confirmLabel: t('z2m.remove.tryAgain'),
    })
    if (!again) return
    const reason = await retryReason(node, options)
    if (reason !== null) {
      await finish(node, options, t('z2m.remove.stillInDominevo', { reason }))
    }
  }

  /** Asks again; null once the device is deleted, else why it was not. */
  const retryReason = async (
    node: RemovableNode,
    options: RemoveNodeOptions,
  ): Promise<string | null> => {
    try {
      const result = await api.removeNode(networkId, node.nodeKey, options)
      if (result.removed) return result.error ?? null
      return result.error ?? t('z2m.remove.refused')
    } catch (err: unknown) {
      return errorText(err)
    }
  }

  const attempt: RemoveNode = async (node, options) => {
    const result = await api.removeNode(networkId, node.nodeKey, options)
    if (result.removed) {
      if (result.error !== undefined) await finish(node, options, result.error)
      return true
    }
    const title = t('z2m.remove.failedTitle')
    const message = result.error ?? t('z2m.remove.refused')
    if (options.force || !features.supportsForceRemove) {
      notice({ title, message })
      return false
    }
    const anyway = await confirm({
      title,
      message,
      confirmLabel: t('z2m.remove.anyway'),
      destructive: true,
    })
    return anyway ? attempt(node, { ...options, force: true }) : false
  }

  return async (node, options) => {
    const ok = await confirm({
      title: t('z2m.remove.title', { label: node.label }),
      message: t('z2m.remove.message'),
      confirmLabel: t('z2m.remove.action'),
      destructive: true,
    })
    if (!ok) return false
    try {
      return await attempt(node, options)
    } catch (err: unknown) {
      notice({ title: t('z2m.remove.failedTitle'), message: errorText(err) })
      return false
    }
  }
}
