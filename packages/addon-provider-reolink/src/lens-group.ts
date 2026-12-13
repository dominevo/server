/**
 * The one connection of a STANDALONE multi-lens camera, shared by its lens cameras.
 *
 * A TrackMix-type camera is one box with one address and one login. Its container
 * holds that address and the credentials; the wide lens camera logs in with them and
 * is the session's owner; the tele lens camera never logs in, it borrows the owner's
 * session (the same shape as a camera behind an NVR, whose session is the hub's).
 *
 * This registry is the in-process rendezvous: a synchronous read, no timers and no
 * scans. Every entry is keyed by the container's stableId, which is stable across
 * re-syncs, and every removal names the entry it removes, so a late teardown of an
 * old device cannot knock out the device that replaced it.
 */

import type { ReolinkBaichuanApi } from '@apocaliss92/nodelink-js'
import type { ReolinkCameraConfig } from './schema.js'
import type { LensKey } from './multifocal-topology.js'

/** What a login needs: read live from the container's config, never copied. */
export type LensConnection = Pick<
  ReolinkCameraConfig,
  'host' | 'port' | 'username' | 'password' | 'transport'
> &
  Partial<Pick<ReolinkCameraConfig, 'uid' | 'udpDiscoveryMethod'>>

/** The camera that opened the session. */
export interface LensOwner<Api> {
  getApi(): Promise<Api>
}

/** A lens camera, as the other lenses see it: what the box's state mirrors into. */
export interface LensMember {
  readonly key: LensKey
  markOnline(online: boolean): void
  applyHubSleepState(sleeping: boolean): void
}

interface GroupEntry<Api> {
  connection: (() => LensConnection) | null
  owner: LensOwner<Api> | null
  readonly members: Map<LensKey, LensMember>
}

export class LensGroups<Api> {
  private readonly groups = new Map<string, GroupEntry<Api>>()

  private entry(groupId: string): GroupEntry<Api> {
    let entry = this.groups.get(groupId)
    if (entry === undefined) {
      entry = { connection: null, owner: null, members: new Map() }
      this.groups.set(groupId, entry)
    }
    return entry
  }

  private prune(groupId: string): void {
    const entry = this.groups.get(groupId)
    if (
      entry !== undefined &&
      entry.connection === null &&
      entry.owner === null &&
      entry.members.size === 0
    ) {
      this.groups.delete(groupId)
    }
  }

  publishConnection(groupId: string, read: () => LensConnection): void {
    this.entry(groupId).connection = read
  }

  dropConnection(groupId: string, read: () => LensConnection): void {
    const entry = this.groups.get(groupId)
    if (entry === undefined || entry.connection !== read) return
    entry.connection = null
    this.prune(groupId)
  }

  connectionOf(groupId: string): LensConnection | null {
    return this.groups.get(groupId)?.connection?.() ?? null
  }

  setOwner(groupId: string, owner: LensOwner<Api>): void {
    this.entry(groupId).owner = owner
  }

  clearOwner(groupId: string, owner: LensOwner<Api>): void {
    const entry = this.groups.get(groupId)
    if (entry === undefined || entry.owner !== owner) return
    entry.owner = null
    this.prune(groupId)
  }

  ownerOf(groupId: string): LensOwner<Api> | null {
    return this.groups.get(groupId)?.owner ?? null
  }

  /** A lens of the same key replaces the previous one. */
  attach(groupId: string, member: LensMember): void {
    this.entry(groupId).members.set(member.key, member)
  }

  detach(groupId: string, member: LensMember): void {
    const entry = this.groups.get(groupId)
    if (entry === undefined || entry.members.get(member.key) !== member) return
    entry.members.delete(member.key)
    this.prune(groupId)
  }

  mirrorOnline(groupId: string, from: LensMember, online: boolean): void {
    for (const member of this.others(groupId, from)) member.markOnline(online)
  }

  mirrorSleep(groupId: string, from: LensMember, sleeping: boolean): void {
    for (const member of this.others(groupId, from)) member.applyHubSleepState(sleeping)
  }

  private others(groupId: string, from: LensMember): LensMember[] {
    const entry = this.groups.get(groupId)
    if (entry === undefined) return []
    return [...entry.members.values()].filter((m) => m !== from)
  }
}

/** The process-wide registry. */
export const reolinkLensGroups = new LensGroups<ReolinkBaichuanApi>()
