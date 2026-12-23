import {
  type NetHost,
  NetHostInputSchema,
  type NetHostInput,
  type NetHostUpdate,
  NetHostUpdateSchema,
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

/**
 * The host records. EVERY method takes the owner first and sees only that user's records:
 * a host another user created does not exist for the caller (D1170) — `null`, `false`, never
 * a refusal that confirms it is there.
 */
export interface HostRegistry {
  list(owner: string): Promise<readonly NetHost[]>
  get(owner: string, hostId: string): Promise<NetHost | null>
  create(owner: string, input: NetHostInput): Promise<NetHost>
  /** `null` when the host is not the owner's. Shares, id, owner and `createdAt` are kept, and so is the favourite mark when the edit does not state it. */
  update(owner: string, hostId: string, input: NetHostUpdate): Promise<NetHost | null>
  remove(owner: string, hostId: string): Promise<boolean>
  addShare(owner: string, hostId: string, input: NetShareInput): Promise<NetShare | null>
  /** Replaces one share's fields, keeping its id; `null` when the host or the share is not the owner's. */
  updateShare(
    owner: string,
    hostId: string,
    shareId: string,
    input: NetShareInput,
  ): Promise<NetShare | null>
  removeShare(owner: string, hostId: string, shareId: string): Promise<boolean>
  /** The owner's hosts whose sign-in, or one of whose shares' sign-in, is this identity. */
  hostsUsingIdentity(owner: string, identityId: string): Promise<readonly string[]>
}

/**
 * A host is written only from what the operator sent: nothing
 * here fills `managedIntegrationId` or `identityId` on its own (D356).
 */
export function createHostRegistry(deps: HostRegistryDeps): HostRegistry {
  const get = async (owner: string, hostId: string): Promise<NetHost | null> =>
    (await deps.hosts.get()).find((h) => h.id === hostId && h.ownerUserId === owner) ?? null

  const replace = async (next: NetHost): Promise<void> => {
    await deps.hosts.update((prev) => prev.map((h) => (h.id === next.id ? next : h)))
  }

  return {
    list: async (owner) => (await deps.hosts.get()).filter((h) => h.ownerUserId === owner),
    get,
    create: async (owner, input) => {
      const at = deps.now()
      const host: NetHost = {
        ...NetHostInputSchema.parse(input),
        id: deps.newId(),
        ownerUserId: owner,
        shares: [],
        createdAt: at,
        updatedAt: at,
      }
      await deps.hosts.update((prev) => [...prev, host])
      return host
    },
    update: async (owner, hostId, input) => {
      const current = await get(owner, hostId)
      if (current === null) return null
      const edit = NetHostUpdateSchema.parse(input)
      const next: NetHost = {
        ...edit,
        // An edit that does not mention the mark keeps it: only the owner saying so changes it.
        favourite: edit.favourite ?? current.favourite,
        id: current.id,
        ownerUserId: current.ownerUserId,
        shares: current.shares,
        createdAt: current.createdAt,
        updatedAt: deps.now(),
      }
      await replace(next)
      return next
    },
    remove: async (owner, hostId) => {
      if ((await get(owner, hostId)) === null) return false
      await deps.hosts.update((prev) => prev.filter((h) => h.id !== hostId))
      return true
    },
    addShare: async (owner, hostId, input) => {
      const current = await get(owner, hostId)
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
    updateShare: async (owner, hostId, shareId, input) => {
      const current = await get(owner, hostId)
      if (current === null || !current.shares.some((s) => s.id === shareId)) return null
      const share: NetShare = { ...NetShareInputSchema.parse(input), id: shareId }
      await replace({
        ...current,
        shares: current.shares.map((s) => (s.id === shareId ? share : s)),
        updatedAt: deps.now(),
      })
      return share
    },
    removeShare: async (owner, hostId, shareId) => {
      const current = await get(owner, hostId)
      if (current === null || !current.shares.some((s) => s.id === shareId)) return false
      await replace({
        ...current,
        shares: current.shares.filter((s) => s.id !== shareId),
        updatedAt: deps.now(),
      })
      return true
    },
    hostsUsingIdentity: async (owner, identityId) =>
      (await deps.hosts.get())
        .filter(
          (h) =>
            h.ownerUserId === owner &&
            (h.identityId === identityId || h.shares.some((s) => s.identityId === identityId)),
        )
        .map((h) => h.id),
  }
}

/** The identity a share signs in with: its own override, else its host's. */
export function shareIdentityId(host: NetHost, share: NetShare): string | null {
  return share.identityId ?? host.identityId
}
