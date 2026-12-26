/**
 * Which integration owns a device (D1256). The hub decides it BEFORE the device exists, here and
 * nowhere else, so no path can leave a device without its integration by accident.
 *
 *  - {@link DeviceOwners.resolve} answers where a new device of an addon goes, or refuses.
 *  - {@link DeviceOwners.assign} is the only writer of the `integrationId` column, together with
 *    {@link DeviceOwners.move} (the administrator's explicit move) and
 *    {@link DeviceOwners.inherit} (a child registered under a device that has one).
 *
 * Only a top-level device is assigned: its descendants carry the same integration.
 */
import {
  bareAddonId,
  COMPOSER_ADDON_ID,
  CORE_BLOCKS_ADDON_ID,
  coreBlockIdFromAddonId,
  defaultIntegrationOf,
  errMsg,
  type IIntegrationInstancesProvider,
  type IScopedLogger,
  userError,
} from '@dominevo/types'
import { collectDescendants } from './device-meta-actions.js'
import type { DeviceMetaStore } from './device-meta-store.js'
import { DEVICE_ALREADY_OWNED, hasOwner, type PersistedDeviceMeta } from './device-meta-types.js'
import { defaultKindOf, deviceKindsOf, shapeOfInstance } from './integration-shape.js'
import { OpenAdds } from './open-adds.js'

/** A registry row, as this module reads it. */
export interface OwnerIntegration {
  readonly id: string
  readonly addonId: string
  readonly name: string
  readonly enabled: boolean
}

/** The part of an addon's `integration-instances` provider the rule reads. */
export type OwnerInstances = Pick<
  IIntegrationInstancesProvider,
  'describe' | 'listInstances' | 'createInstance'
>

export interface DeviceOwnersDeps {
  readonly metaStore: DeviceMetaStore
  readonly logger: IScopedLogger
  /** Every integration of the hub. Throws when the registry cannot be read. */
  readonly listIntegrations: () => Promise<readonly OwnerIntegration[]>
  /** The addon's instances provider AS THE HUB REGISTERED IT; null when it has none. */
  readonly instancesOf: (addonId: string) => OwnerInstances | null
  /** The addon's display name; null when it is not known. */
  readonly addonName: (addonId: string) => Promise<string | null>
  /** Announce a device whose integration changed. */
  readonly announce: (deviceId: number, integrationId: string) => void
}

export interface OwnerRequest {
  readonly addonId: string
  /** The integration the caller named; absent = the hub decides. */
  readonly requested?: string | undefined
  /** Refuse the integration named when it is switched off, as the default one always is. */
  readonly onlyIfOn?: boolean | undefined
}

export interface OwningIntegration {
  readonly kind: 'integration'
  readonly id: string
  readonly name: string
  /** The hub created it for this device. */
  readonly created: boolean
}

export type ResolvedOwner = OwningIntegration | { readonly kind: 'none' }

/** A device being registered, as {@link DeviceOwners.inherit} reads it. */
export interface InheritingDevice {
  readonly deviceId: number
  readonly addonId: string
  readonly parentId: number | null
  /** The integration its own row carries. */
  readonly current: string | undefined
}

export interface InheritedOwner {
  readonly integrationId: string
  readonly deviceIds: readonly number[]
}

interface CreatePlan {
  readonly kind: 'create'
  readonly name: string
  readonly instanceKind: string
}

export type OwnerPlan = ResolvedOwner | CreatePlan

interface Chosen {
  readonly kind: 'chosen'
  /** The default one; switched off only when every one is. */
  readonly row: OwnerIntegration
  readonly among: readonly OwnerIntegration[]
}

type Decision =
  | Chosen
  | CreatePlan
  /** `declared`: the addon says its devices have none; otherwise nothing describes them. */
  | { readonly kind: 'none'; readonly declared: boolean }
  | { readonly kind: 'required' }
  | { readonly kind: 'unread'; readonly integrationIds: readonly string[] }

/** What {@link DeviceOwners.preview} answers. */
export type OwnerPreview =
  | { readonly kind: 'integration'; readonly integration: OwnerIntegration }
  | { readonly kind: 'create'; readonly name: string }
  | { readonly kind: 'none' }
  /** Not known now, or the add would be refused with a reason only the add can give. */
  | { readonly kind: 'undecided' }
  /** The integration named does not exist, or cannot hold devices of the addon. */
  | { readonly kind: 'unknown' }

const NO_OWNER: ResolvedOwner = { kind: 'none' }

function owning(integration: OwnerIntegration): OwningIntegration {
  return { kind: 'integration', id: integration.id, name: integration.name, created: false }
}

/**
 * The addon whose integration holds the devices of `addonId`. Composed devices and the devices of a
 * core block hang from the one integration of `core-blocks`, which a block cannot own itself
 * (`blocks-integration.ts`). No other addon may hold another addon's devices.
 */
export function homeAddonOf(addonId: string): string {
  const bare = bareAddonId(addonId)
  return bare === COMPOSER_ADDON_ID || coreBlockIdFromAddonId(bare) !== null
    ? CORE_BLOCKS_ADDON_ID
    : bare
}

function mayHold(row: OwnerIntegration, addonId: string): boolean {
  const holder = bareAddonId(row.addonId)
  return holder === bareAddonId(addonId) || holder === homeAddonOf(addonId)
}

/** The default one of several: the addon's own, else the lowest-numbered that is on. */
function choose(
  rows: readonly OwnerIntegration[],
  addonDefaults: readonly string[],
): Chosen | null {
  const on = rows.filter((row) => row.enabled)
  const row =
    on.find((r) => addonDefaults.includes(r.id)) ?? defaultIntegrationOf(on) ?? rows[0] ?? null
  return row === null ? null : { kind: 'chosen', row, among: rows }
}

/** How long a list waits for an addon to say what its integrations are. */
const PREVIEW_WAIT_MS = 2_000

export class DeviceOwners {
  /** The default integration being created, per addon: concurrent adoptions make ONE. */
  private readonly creating = new Map<string, Promise<OwningIntegration>>()

  /** The addons that did not answer a preview in time, while that answer is still missing. */
  private readonly late = new Set<string>()

  /** The previews that fail now, so that a polled list says it once. */
  private readonly failing = new Set<string>()

  /** The adds running now: what one of them made is not another's to take away. */
  readonly adds: OpenAdds = new OpenAdds()

  constructor(private readonly deps: DeviceOwnersDeps) {}

  /** Where a new device of the addon goes. Creates the addon's default integration when it has none. */
  async resolve(request: OwnerRequest): Promise<ResolvedOwner> {
    const plan = await this.plan(request)
    return plan.kind === 'create' ? this.createDefault(request.addonId) : plan
  }

  /** {@link resolve} without its one effect: a caller shows it before anything is created. */
  async plan(request: OwnerRequest): Promise<OwnerPlan> {
    const { addonId, requested, onlyIfOn } = request
    if (requested !== undefined) {
      return owning(
        onlyIfOn === true
          ? await this.requireOpenHome(addonId, requested)
          : await this.requireHome(addonId, requested),
      )
    }
    const home = homeAddonOf(request.addonId)
    const decision = await this.reading(home, () => this.decide(home))
    switch (decision.kind) {
      case 'none':
        if (!decision.declared) {
          this.deps.logger.info(
            'device owner: the addon has no integrations, its device has none',
            {
              tags: { addonId: home },
            },
          )
        }
        return NO_OWNER
      case 'create':
        return decision
      case 'required': {
        const addon = await this.nameOf(home)
        throw userError(
          'system.device-owner-required',
          { addon },
          `"${addon}" needs an integration before its devices can be added. Create it on the Integrations page, then add the device to it.`,
        )
      }
      case 'unread':
        return this.refuseUnread(home, decision.integrationIds)
      case 'chosen':
        return this.takeChosen(home, decision)
    }
  }

  /**
   * Where a device found by the addon would go, for a list that is read again and again: nothing is
   * created and nothing is refused, and an addon that does not answer delays it once, not each time.
   */
  async preview(request: OwnerRequest): Promise<OwnerPreview> {
    const asked = `${bareAddonId(request.addonId)}\n${request.requested === undefined ? 'default' : 'named'}`
    try {
      const preview = await this.previewNow(request)
      this.failing.delete(asked)
      return preview
    } catch (err) {
      const level = this.failing.has(asked) ? 'debug' : 'warn'
      this.failing.add(asked)
      this.deps.logger[level]('device owner: not known where a found device would go', {
        tags: { addonId: bareAddonId(request.addonId) },
        meta: { error: errMsg(err) },
      })
      return { kind: 'undecided' }
    }
  }

  private async previewNow(request: OwnerRequest): Promise<OwnerPreview> {
    if (request.requested !== undefined) {
      const row = (await this.deps.listIntegrations()).find((i) => i.id === request.requested)
      return row !== undefined && mayHold(row, request.addonId)
        ? { kind: 'integration', integration: row }
        : { kind: 'unknown' }
    }
    const decision = await this.decideInTime(homeAddonOf(request.addonId))
    switch (decision.kind) {
      case 'none':
        return { kind: 'none' }
      case 'create':
        return { kind: 'create', name: decision.name }
      case 'chosen':
        return { kind: 'integration', integration: decision.row }
      case 'required':
      case 'unread':
        return { kind: 'undecided' }
    }
  }

  /** {@link decide}, given up on after a moment; not asked again until the addon has answered. */
  private async decideInTime(home: string): Promise<Decision> {
    if (this.late.has(home)) throw new Error(`"${home}" has not answered yet`)
    const deciding = this.decide(home)
    let timer: ReturnType<typeof setTimeout> | undefined
    const tooLate = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        this.late.add(home)
        const answered = (): boolean => this.late.delete(home)
        deciding.then(answered, answered)
        reject(new Error(`"${home}" did not answer in ${PREVIEW_WAIT_MS} ms`))
      }, PREVIEW_WAIT_MS)
      timer.unref()
    })
    try {
      return await Promise.race([deciding, tooLate])
    } finally {
      clearTimeout(timer)
    }
  }

  /** The rule for a device nobody named an integration for. Reads only; a read that fails throws. */
  private async decide(home: string): Promise<Decision> {
    const rows = (await this.deps.listIntegrations()).filter((i) => bareAddonId(i.addonId) === home)
    const instances = this.deps.instancesOf(home)
    if (instances === null) {
      // Nothing describes the addon's integrations: a device goes to the one it has, if any.
      return choose(rows, []) ?? { kind: 'none', declared: false }
    }
    const kinds = deviceKindsOf(await instances.describe())
    if (kinds.length === 0) return { kind: 'none', declared: true }
    const defaultKind = defaultKindOf(kinds)
    // Only the operator can make a connection; the ones already made can hold the device.
    if (defaultKind === null) return choose(rows, []) ?? { kind: 'required' }
    const listed = await instances.listInstances({})
    const shaped = rows.map((row) => ({
      row,
      shape: shapeOfInstance(
        kinds,
        listed.find((i) => i.id === row.id),
      ),
    }))
    const direct = shaped.filter((s) => s.shape === 'direct').map((s) => s.row)
    const addonDefaults = kinds.filter((kind) => kind.addonDefault).map((kind) => kind.id)
    const chosen = choose(
      direct,
      listed.filter((i) => addonDefaults.includes(i.kind)).map((i) => i.id),
    )
    if (chosen !== null) return chosen
    // One of them may be the default: neither guess it nor make a second one.
    const unread = shaped.filter((s) => s.shape === 'unknown').map((s) => s.row.id)
    if (unread.length > 0) return { kind: 'unread', integrationIds: unread }
    return { kind: 'create', name: await this.nameOf(home), instanceKind: defaultKind.id }
  }

  /** The live integration a device has now; null when it has none, or one that no longer exists. */
  async current(meta: PersistedDeviceMeta): Promise<OwningIntegration | null> {
    const id = meta.integrationId
    if (id === undefined || id === '') return null
    const row = (await this.integrations(meta.addonId)).find((i) => i.id === id)
    return row === undefined ? null : owning(row)
  }

  /** The integration exists and may hold devices of the addon; refused otherwise. */
  async requireHome(addonId: string, integrationId: string): Promise<OwnerIntegration> {
    const row = (await this.integrations(addonId)).find((i) => i.id === integrationId)
    if (row === undefined) {
      this.refused(addonId, integrationId, 'no such integration')
      throw userError(
        'system.device-owner-unknown',
        { integrationId },
        `The integration "${integrationId}" does not exist. Nothing was changed.`,
      )
    }
    if (!mayHold(row, addonId)) {
      this.refused(addonId, integrationId, `it belongs to ${bareAddonId(row.addonId)}`)
      const addon = await this.nameOf(addonId)
      throw userError(
        'system.device-owner-foreign',
        { integration: row.name, addon },
        `The integration "${row.name}" belongs to another addon and cannot hold devices of "${addon}".`,
      )
    }
    return row
  }

  /** {@link requireHome}, and it is switched on: what a found device is added to. */
  async requireOpenHome(addonId: string, integrationId: string): Promise<OwnerIntegration> {
    const row = await this.requireHome(addonId, integrationId)
    if (!row.enabled) this.refuseOff(addonId, row)
    return row
  }

  /**
   * Give a device its integration, and its descendants with it. The one it already has is a no-op.
   * A child follows the device it is part of, whatever was asked. A device another integration owns
   * is refused: only {@link move} changes an owner. `parentId` names the parent of a child that is
   * being created: its own row does not carry it yet.
   */
  async assign(deviceId: number, integrationId: string, parentId?: number | null): Promise<void> {
    const meta = await this.requireRow(deviceId)
    const root = await this.rootOf(meta, parentId ?? null)
    if (root.id !== meta.id && hasOwner(root)) {
      if (root.integrationId !== integrationId) {
        this.deps.logger.info('device owner: a child follows its parent, not the one asked for', {
          tags: { deviceId, integrationId: root.integrationId },
          meta: { parentDeviceId: root.id, asked: integrationId },
        })
      }
      await this.write(deviceId, root.integrationId, () => null)
      return
    }
    // The one it already has: nothing to read, nothing to write (every boot comes through here).
    if (meta.integrationId === integrationId) return
    await this.requireHome(meta.addonId, integrationId)
    const known = new Set((await this.integrations(meta.addonId)).map((i) => i.id))
    // An owner that no longer exists owns nothing: the device is free.
    await this.write(deviceId, integrationId, (now) =>
      hasOwner(now) && now.integrationId !== integrationId && known.has(now.integrationId)
        ? now.integrationId
        : null,
    )
  }

  /**
   * {@link assign} once the device exists: the integration must STILL exist. It can be deleted while
   * the addon was at work, and the device already carries its id then.
   */
  async confirm(deviceId: number, integrationId: string): Promise<void> {
    const meta = await this.requireRow(deviceId)
    if (meta.integrationId === integrationId) {
      const rows = await this.tryIntegrations(deviceId)
      // Not readable now is not "deleted": the id was checked when it was written.
      if (rows === null || rows.some((i) => i.id === integrationId)) return
    }
    await this.requireHome(meta.addonId, integrationId)
    await this.assign(deviceId, integrationId)
  }

  /** The administrator's explicit move of a top-level device, with its descendants. */
  async move(deviceId: number, integrationId: string): Promise<void> {
    const meta = await this.requireRow(deviceId)
    const root = await this.rootOf(meta, null)
    if (root.id !== meta.id) {
      throw userError(
        'system.device-owner-follows-parent',
        { device: meta.name, parent: root.name },
        `"${meta.name}" is part of "${root.name}" and always has the same integration. Move "${root.name}" instead.`,
      )
    }
    await this.requireHome(meta.addonId, integrationId)
    await this.write(deviceId, integrationId, () => null)
    this.deps.logger.info('device owner: moved to another integration', {
      tags: { deviceId, integrationId },
      meta: { from: meta.integrationId ?? null },
    })
  }

  /**
   * A device registered under a parent of its addon has the integration of that parent, whatever its
   * own row says; its descendants with it. Runs INSIDE the caller's meta write lock; answers the
   * devices that changed, for the caller to announce.
   */
  async inherit(device: InheritingDevice): Promise<InheritedOwner | null> {
    const { deviceId, addonId, parentId, current } = device
    if (parentId === null || parentId === deviceId) return null
    const { rows } = this.deps.metaStore
    const parent = (await rows.get(parentId))?.meta
    if (parent === undefined || parent.addonId !== addonId || !hasOwner(parent)) return null
    const { integrationId } = parent
    if (current === integrationId) return null
    const below = (await collectDescendants(this.deps.metaStore, deviceId)).filter(
      (m) => m.addonId === addonId && m.integrationId !== integrationId,
    )
    const written = [deviceId, ...below.map((m) => m.id)]
    for (const id of written) await rows.setIntegration(id, integrationId)
    if (current !== undefined && current !== '') {
      this.deps.logger.info('device owner: a child follows its parent, not the one it had', {
        tags: { deviceId, integrationId },
        meta: { parentDeviceId: parentId, had: current },
      })
    }
    return { integrationId, deviceIds: written }
  }

  announce(deviceId: number, integrationId: string): void {
    this.deps.announce(deviceId, integrationId)
  }

  // ── Internals ──────────────────────────────────────────────────────

  private async createDefault(addonId: string): Promise<OwningIntegration> {
    const home = homeAddonOf(addonId)
    const running = this.creating.get(home)
    // Made for the adoption that started it, not for this one.
    if (running !== undefined) return { ...(await running), created: false }
    const run = this.createDefaultNow(home)
    this.creating.set(home, run)
    try {
      return await run
    } finally {
      this.creating.delete(home)
    }
  }

  private async createDefaultNow(home: string): Promise<OwningIntegration> {
    // Asked again: the integration may have landed between the caller's read and this one.
    const plan = await this.plan({ addonId: home })
    if (plan.kind === 'integration') return plan
    const instances = this.deps.instancesOf(home)
    if (plan.kind === 'none' || instances === null) {
      throw new Error(`device owner: the integrations of "${home}" changed while one was created`)
    }
    const { id } = await instances.createInstance({ name: plan.name, kind: plan.instanceKind })
    this.deps.logger.info('device owner: created the default integration of the addon', {
      tags: { addonId: home, integrationId: id },
      meta: { name: plan.name, kind: plan.instanceKind },
    })
    return { kind: 'integration', id, name: plan.name, created: true }
  }

  private takeChosen(home: string, { row, among }: Chosen): OwningIntegration {
    if (!row.enabled) this.refuseOff(home, row)
    if (among.length > 1) {
      this.deps.logger.info('device owner: the addon has several integrations, using its default', {
        tags: { addonId: home, integrationId: row.id },
        meta: { all: among.map((i) => i.id) },
      })
    }
    return owning(row)
  }

  private refuseOff(addonId: string, { id, name }: OwnerIntegration): never {
    this.refused(addonId, id, 'it is switched off')
    throw userError(
      'system.device-owner-disabled',
      { integration: name },
      `The integration "${name}" is switched off. Turn it on, then add the device.`,
    )
  }

  /**
   * Write the owner on the device and every descendant of the same addon, under the lock.
   * `blockedBy` judges the row as it is INSIDE the lock and names the integration in the way.
   */
  private async write(
    deviceId: number,
    integrationId: string,
    blockedBy: (now: PersistedDeviceMeta) => string | null,
  ): Promise<void> {
    const { metaStore } = this.deps
    const outcome = await metaStore.withMetaWriteLock(async () => {
      const now = await this.requireRow(deviceId)
      const blocker = blockedBy(now)
      if (blocker !== null) return { blocker, device: now, written: [] }
      const tree = [now, ...(await collectDescendants(metaStore, deviceId))].filter(
        (m) => m.addonId === now.addonId && m.integrationId !== integrationId,
      )
      for (const m of tree) await metaStore.rows.setIntegration(m.id, integrationId)
      return { blocker: null, device: now, written: tree.map((m) => m.id) }
    })
    if (outcome.blocker !== null) await this.refuseOwned(outcome.device, outcome.blocker)
    for (const id of outcome.written) this.deps.announce(id, integrationId)
  }

  private async refuseOwned(device: PersistedDeviceMeta, ownerId: string): Promise<never> {
    const owner = (await this.integrations(device.addonId)).find((i) => i.id === ownerId)
    const integration = owner?.name ?? ownerId
    this.deps.logger.warn('device owner: refused, the device already has an integration', {
      tags: { deviceId: device.id, integrationId: ownerId },
    })
    throw userError(
      DEVICE_ALREADY_OWNED,
      { device: device.name, integration },
      `"${device.name}" already belongs to the integration "${integration}".`,
    )
  }

  /** The top of the device's own tree: a parent of ANOTHER addon has its own integration. */
  private async rootOf(
    meta: PersistedDeviceMeta,
    parentId: number | null,
  ): Promise<PersistedDeviceMeta> {
    const seen = new Set([meta.id])
    let top = meta
    let next = meta.parentDeviceId ?? parentId
    while (next !== null && !seen.has(next)) {
      seen.add(next)
      const parent = (await this.deps.metaStore.rows.get(next))?.meta
      if (parent === undefined || parent.addonId !== meta.addonId) break
      top = parent
      next = parent.parentDeviceId ?? null
    }
    return top
  }

  private async requireRow(deviceId: number): Promise<PersistedDeviceMeta> {
    const row = await this.deps.metaStore.rows.get(deviceId)
    if (row === null) throw new Error(`[device-manager] unknown device id=${deviceId}`)
    return row.meta
  }

  private async tryIntegrations(deviceId: number): Promise<readonly OwnerIntegration[] | null> {
    try {
      return await this.deps.listIntegrations()
    } catch (err) {
      this.deps.logger.warn('device owner: the integration of a new device was not confirmed', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
      return null
    }
  }

  private integrations(addonId: string): Promise<readonly OwnerIntegration[]> {
    return this.reading(addonId, () => this.deps.listIntegrations())
  }

  /** A read that failed is not "there is none": the device is refused, never left without an owner. */
  private async reading<T>(addonId: string, read: () => Promise<T>): Promise<T> {
    try {
      return await read()
    } catch (err) {
      this.deps.logger.warn('device owner: refused, the integrations could not be read', {
        tags: { addonId: bareAddonId(addonId) },
        meta: { error: errMsg(err) },
      })
      return this.unreadable(addonId)
    }
  }

  private async refuseUnread(home: string, integrationIds: readonly string[]): Promise<never> {
    this.deps.logger.warn(
      'device owner: refused, the addon has not read yet what its integrations are',
      { tags: { addonId: home }, meta: { integrationIds } },
    )
    return this.unreadable(home)
  }

  private async unreadable(addonId: string): Promise<never> {
    const addon = await this.nameOf(addonId)
    throw userError(
      'system.device-owner-unreadable',
      { addon },
      `The integrations of "${addon}" cannot be read now. Nothing was changed: try again in a moment.`,
    )
  }

  private refused(addonId: string, integrationId: string, reason: string): void {
    this.deps.logger.warn('device owner: refused', {
      tags: { addonId: bareAddonId(addonId), integrationId },
      meta: { reason },
    })
  }

  /** The addon's display name; its id when the name is not known. */
  async nameOf(addonId: string): Promise<string> {
    const bare = bareAddonId(addonId)
    try {
      return (await this.deps.addonName(bare)) ?? bare
    } catch (err) {
      this.deps.logger.debug('device owner: the addon name could not be read, using its id', {
        tags: { addonId: bare },
        meta: { error: errMsg(err) },
      })
      return bare
    }
  }
}
