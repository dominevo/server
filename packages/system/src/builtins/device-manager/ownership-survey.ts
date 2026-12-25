/**
 * Which top-level devices have no valid integration, and what the hub would do about each (D1259).
 * Reading only: {@link OwnershipRepair} is what acts on it.
 *
 * A device is given an integration only when it can belong to ONE. That is stricter than the rule of
 * a new device (`DeviceOwners.plan`), which may pick a default among several: there somebody is adding
 * the device now, here nobody knows where it came from.
 *
 * What cannot be known now (an addon that has not started, an integration not read yet) is a reason
 * of its own, never "it has none".
 */
import {
  bareAddonId,
  type DeviceOwnerIssue,
  type DeviceOwnerLeftReason,
  type DeviceOwnerRepair,
  errMsg,
  type IScopedLogger,
  SERVICE_INSTANCE_INFO_KEY,
} from '@dominevo/types'
import { declaresCapability } from '../shared/all-notification-targets.js'
import type { DeviceMetaStore } from './device-meta-store.js'
import { hasOwner, isTopOfAddon, type PersistedDeviceMeta } from './device-meta-types.js'
import {
  type DeviceOwners,
  homeAddonOf,
  type OwnerInstances,
  type OwnerIntegration,
} from './device-owner.js'
import type { DeviceRow } from './device-row-store.js'
import { defaultKindOf, deviceKindsOf, shapeOfInstance } from './integration-shape.js'

export interface InstalledAddon {
  readonly id: string
  /** The manifest's capability entries; undefined when the roster does not carry them. */
  readonly capabilities: readonly unknown[] | undefined
}

export interface OwnershipSurveyDeps {
  readonly owners: DeviceOwners
  readonly metaStore: DeviceMetaStore
  readonly logger: IScopedLogger
  /**
   * Every row of the integration registry, the ones the Integrations page hides included: a row
   * missing here reads as an integration that is gone. Throws when it cannot be read.
   */
  readonly listRegistered: () => Promise<readonly RegisteredIntegration[]>
  readonly instancesOf: (addonId: string) => OwnerInstances | null
  /** The installed addons, running or not. */
  readonly installed: () => Promise<readonly InstalledAddon[]>
}

export interface OwnershipSurvey {
  readonly checked: number
  readonly owned: number
  /** Devices per addon that declares no integration for them. */
  readonly byDeclaration: ReadonlyMap<string, number>
  readonly issues: readonly DeviceOwnerIssue[]
}

/** What an addon's integrations allow for a device that has none. */
type Verdict = DeviceOwnerRepair | { readonly kind: 'declared-none' }

function left(reason: DeviceOwnerLeftReason): DeviceOwnerRepair {
  return { kind: 'none', reason }
}

function assignTo(row: OwnerIntegration): DeviceOwnerRepair {
  return { kind: 'assign', integrationId: row.id, name: row.name }
}

/** A registry row as the survey reads it: a services instance never holds devices. */
export interface RegisteredIntegration extends OwnerIntegration {
  readonly info: Readonly<Record<string, unknown>>
}

/** A child follows its parent, so only the top is judged. */
function isTop({ meta }: DeviceRow, byId: ReadonlyMap<number, DeviceRow>): boolean {
  const { parentDeviceId } = meta
  return isTopOfAddon(meta, parentDeviceId === null ? undefined : byId.get(parentDeviceId)?.meta)
}

/** Throws when the integrations or the devices cannot be read. */
export async function surveyOwnership(
  deps: OwnershipSurveyDeps,
  addonId?: string,
): Promise<OwnershipSurvey> {
  const integrations = await deps.listRegistered()
  const rows = await deps.metaStore.rows.listAll()
  const byIntegration = new Map(integrations.map((row) => [row.id, row]))
  const byId = new Map(rows.map((row) => [row.meta.id, row]))
  const wanted = addonId === undefined ? null : homeAddonOf(addonId)
  // A reserved row that no device ever registered is not a device.
  const tops = rows
    .filter((row) => row.registered && isTop(row, byId))
    .map((row) => row.meta)
    .filter((meta) => wanted === null || homeAddonOf(meta.addonId) === wanted)

  const verdicts = new AddonVerdicts(deps, integrations)
  const byDeclaration = new Map<string, number>()
  const issues: DeviceOwnerIssue[] = []
  for (const meta of tops) {
    const problem = problemOf(meta, byIntegration)
    if (problem === null) continue
    const verdict = await repairOf(deps, verdicts, meta, problem)
    if (verdict.kind === 'declared-none') {
      byDeclaration.set(meta.addonId, (byDeclaration.get(meta.addonId) ?? 0) + 1)
      continue
    }
    issues.push({
      deviceId: meta.id,
      name: meta.name,
      addonId: meta.addonId,
      problem,
      integrationId: hasOwner(meta) ? meta.integrationId : null,
      repair: verdict,
    })
  }
  const declared = [...byDeclaration.values()].reduce((sum, count) => sum + count, 0)
  return {
    checked: tops.length,
    owned: tops.length - issues.length - declared,
    byDeclaration,
    issues,
  }
}

function problemOf(
  meta: PersistedDeviceMeta,
  integrations: ReadonlyMap<string, OwnerIntegration>,
): DeviceOwnerIssue['problem'] | null {
  if (!hasOwner(meta)) return 'unowned'
  const owner = integrations.get(meta.integrationId)
  if (owner === undefined) return 'gone'
  const holder = bareAddonId(owner.addonId)
  return holder === bareAddonId(meta.addonId) || holder === homeAddonOf(meta.addonId)
    ? null
    : 'foreign'
}

async function repairOf(
  deps: OwnershipSurveyDeps,
  verdicts: AddonVerdicts,
  meta: PersistedDeviceMeta,
  problem: DeviceOwnerIssue['problem'],
): Promise<Verdict> {
  // An owner that exists is never replaced: moving is the administrator's.
  if (problem === 'foreign') return left('other-addon')
  if (deps.owners.adds.isOpen(meta.addonId)) return left('being-added')
  const verdict = await verdicts.of(meta.addonId)
  if (problem !== 'gone') return verdict
  if (verdict.kind === 'declared-none') return left('no-integrations')
  // It names an integration that was not the one left. Only where every integration of the addon
  // is a mere list of devices it reaches by itself is one as good as the other.
  return verdict.kind === 'none' || (await verdicts.onlyDirect(meta.addonId))
    ? verdict
    : left('connection-gone')
}

/** One verdict per addon: every device of an addon without a valid integration gets the same. */
class AddonVerdicts {
  private readonly known = new Map<string, Promise<Verdict>>()
  private roster: Promise<readonly InstalledAddon[]> | null = null

  constructor(
    private readonly deps: OwnershipSurveyDeps,
    private readonly integrations: readonly RegisteredIntegration[],
  ) {}

  of(addonId: string): Promise<Verdict> {
    const home = homeAddonOf(addonId)
    // Composed devices hang from an integration another addon keeps: only that addon makes it.
    const guest = home !== bareAddonId(addonId)
    const key = `${home}:${String(guest)}`
    const known = this.known.get(key)
    if (known !== undefined) return known
    const run = this.judge(home, guest)
    this.known.set(key, run)
    return run
  }

  /** Does every integration of the addon hold devices it reaches one by one? Unknown = no. */
  async onlyDirect(addonId: string): Promise<boolean> {
    const instances = this.deps.instancesOf(homeAddonOf(addonId))
    if (instances === null) return false
    try {
      return deviceKindsOf(await instances.describe()).every((kind) => kind.shape === 'direct')
    } catch {
      return false
    }
  }

  private async judge(home: string, guest: boolean): Promise<Verdict> {
    const rows = this.integrations.filter(
      (row) => bareAddonId(row.addonId) === home && row.info[SERVICE_INSTANCE_INFO_KEY] !== true,
    )
    const instances = this.deps.instancesOf(home)
    if (instances === null) return this.withoutProvider(home, rows)
    try {
      const kinds = deviceKindsOf(await instances.describe())
      if (kinds.length === 0) return { kind: 'declared-none' }
      const [only] = rows
      if (only === undefined) {
        if (guest) return left('addon-not-ready')
        if (defaultKindOf(kinds) === null) return left('needs-integration')
        return { kind: 'create', name: await this.deps.owners.nameOf(home) }
      }
      if (rows.length > 1) return left('several-integrations')
      if (new Set(kinds.map((kind) => kind.shape)).size === 1) return assignTo(only)
      const listed = await instances.listInstances({})
      const shape = shapeOfInstance(
        kinds,
        listed.find((instance) => instance.id === only.id),
      )
      if (shape === 'unknown') return left('addon-not-ready')
      return shape === 'direct' ? assignTo(only) : left('connection-or-single')
    } catch (err) {
      this.deps.logger.warn('device ownership: the addon did not say what its integrations are', {
        tags: { addonId: home },
        meta: { error: errMsg(err) },
      })
      return left('addon-not-ready')
    }
  }

  /** Not running yet, not installed, or an addon that declares it has no integrations at all. */
  private async withoutProvider(home: string, rows: readonly OwnerIntegration[]): Promise<Verdict> {
    this.roster ??= this.deps.installed()
    let roster: readonly InstalledAddon[]
    try {
      roster = await this.roster
    } catch (err) {
      this.deps.logger.warn('device ownership: the installed addons could not be read', {
        tags: { addonId: home },
        meta: { error: errMsg(err) },
      })
      return left('addon-not-ready')
    }
    const addon = roster.find((item) => item.id === home)
    if (addon === undefined) return left('addon-not-installed')
    if (
      addon.capabilities === undefined ||
      declaresCapability(addon.capabilities, 'integration-instances')
    ) {
      return left('addon-not-ready')
    }
    const [only] = rows
    if (only === undefined) return { kind: 'declared-none' }
    return rows.length > 1 ? left('several-integrations') : assignTo(only)
  }
}
