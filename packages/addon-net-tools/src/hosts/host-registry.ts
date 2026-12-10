import {
  type NetHost,
  NetHostInputSchema,
  type NetHostInput,
  type NetShare,
  NetShareInputSchema,
} from '@dominevo/types'
import type { z } from 'zod'
import type { StateCell } from '../state-cell.js'

export type NetShareInput = z.input<typeof NetShareInputSchema>

export interface HostRegistryDeps {
  readonly hosts: StateCell<readonly NetHost[]>
  readonly now: () => number
  readonly newId: () => string
}

export interface HostRegistry {
  list(): Promise<readonly NetHost[]>
  get(hostId: string): Promise<NetHost | null>
  create(input: NetHostInput): Promise<NetHost>
  /** `null` when the host does not exist. Shares, id and `createdAt` are kept. */
  update(hostId: string, input: NetHostInput): Promise<NetHost | null>
  remove(hostId: string): Promise<boolean>
  addShare(hostId: string, input: NetShareInput): Promise<NetShare | null>
  removeShare(hostId: string, shareId: string): Promise<boolean>
  /** Hosts whose sign-in, or one of whose shares' sign-in, is this identity. */
  hostsUsingIdentity(identityId: string): Promise<readonly string[]>
}

/**
 * The host records. A host is written only from what the operator sent: nothing
 * here fills `managedIntegrationId` or `identityId` on its own (D356).
 */
export function createHostRegistry(deps: HostRegistryDeps): HostRegistry {
  const get = async (hostId: string): Promise<NetHost | null> =>
    (await deps.hosts.get()).find((h) => h.id === hostId) ?? null

  const replace = async (next: NetHost): Promise<void> => {
    await deps.hosts.update((prev) => prev.map((h) => (h.id === next.id ? next : h)))
  }

  return {
    list: () => deps.hosts.get(),
    get,
    create: async (input) => {
      const at = deps.now()
      const host: NetHost = {
        ...NetHostInputSchema.parse(input),
        id: deps.newId(),
        shares: [],
        createdAt: at,
        updatedAt: at,
      }
      await deps.hosts.update((prev) => [...prev, host])
      return host
    },
    update: async (hostId, input) => {
      const current = await get(hostId)
      if (current === null) return null
      const next: NetHost = {
        ...NetHostInputSchema.parse(input),
        id: current.id,
        shares: current.shares,
        createdAt: current.createdAt,
        updatedAt: deps.now(),
      }
      await replace(next)
      return next
    },
    remove: async (hostId) => {
      if ((await get(hostId)) === null) return false
      await deps.hosts.update((prev) => prev.filter((h) => h.id !== hostId))
      return true
    },
    addShare: async (hostId, input) => {
      const current = await get(hostId)
      if (current === null) return null
      const share: NetShare = {
        ...NetShareInputSchema.parse(input),
        id: deps.newId(),
      }
      await replace({
        ...current,
        shares: [...current.shares, share],
        updatedAt: deps.now(),
      })
      return share
    },
    removeShare: async (hostId, shareId) => {
      const current = await get(hostId)
      if (current === null || !current.shares.some((s) => s.id === shareId)) return false
      await replace({
        ...current,
        shares: current.shares.filter((s) => s.id !== shareId),
        updatedAt: deps.now(),
      })
      return true
    },
    hostsUsingIdentity: async (identityId) =>
      (await deps.hosts.get())
        .filter(
          (h) => h.identityId === identityId || h.shares.some((s) => s.identityId === identityId),
        )
        .map((h) => h.id),
  }
}

/** The identity a share signs in with: its own override, else its host's. */
export function shareIdentityId(host: NetHost, share: NetShare): string | null {
  return share.identityId ?? host.identityId
}
