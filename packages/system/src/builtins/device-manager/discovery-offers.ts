/**
 * What discovery offers, decided in one place (planning#1593): the list of proposals, the tab of an
 * integration, a scan, and the door that adds a device all ask {@link OfferJudge}.
 *
 *  - what the addon already has, an integration already set up, a candidate whose integration is gone
 *    and one from an addon that is too old are not offered;
 *  - what ANOTHER addon already added is shown as added and refused at the door;
 *  - where it would go is the owner rule's own answer (D1256), asked without any effect.
 *
 * A read that fails hides nothing and refuses nothing: the door still has the owner rule behind it.
 */
import {
  type DiscoveryAddedAs,
  type DiscoveryProposal,
  type DiscoveryTarget,
  errMsg,
  type IScopedLogger,
  isSameAddonId,
  type OfferedCandidate,
  type OfferedProposal,
  userError,
} from '@dominevo/types'
import type { DeviceOwners, OwnerIntegration } from './device-owner.js'
import type { DiscoveryProposalStore } from './discovery-proposal-store.js'
import { type AddonView, type DeclaredDevice, SameDevices } from './same-device.js'

type Candidate = DiscoveryProposal['candidate']

/** A device of the hub, as an answer names it. */
export interface HubDevice extends Omit<DeclaredDevice, 'identifiers'> {
  readonly name: string
  readonly integrationId: string | null
}

export interface DiscoveryOffersDeps {
  readonly store: Pick<DiscoveryProposalStore, 'listReadable'>
  readonly owners: Pick<DeviceOwners, 'preview'>
  readonly devices: () => Promise<readonly HubDevice[]>
  /** What the identity index holds; null until it has loaded. */
  readonly identities: () => readonly DeclaredDevice[] | null
  readonly integrations: () => Promise<readonly OwnerIntegration[]>
  /** `stableId`s of the candidates that became an integration. */
  readonly originStableIds: () => Promise<ReadonlySet<string>>
  readonly logger: IScopedLogger
}

/** Why a candidate is not offered. */
export type HiddenReason = 'own-device' | 'integration-exists' | 'integration-gone' | 'outdated'

export interface Verdict {
  readonly hidden: HiddenReason | null
  readonly target: DiscoveryTarget
  readonly addedAs: DiscoveryAddedAs | null
  /** The device the SAME addon made of it. */
  readonly own: HubDevice | null
}

const UNDECIDED: DiscoveryTarget = { kind: 'undecided' }

/**
 * An addon from before the typed field names the integration inside the candidate's configuration.
 * Not read, and not ignored either: without it the device would go to the default integration.
 */
function isOutdated({ integrationId, prefilledConfig }: Candidate): boolean {
  const untyped = prefilledConfig['integrationId']
  return integrationId === undefined && typeof untyped === 'string' && untyped !== ''
}

interface Snapshot {
  readonly devices: readonly HubDevice[]
  readonly origins: ReadonlySet<string>
  readonly integrationNames: ReadonlyMap<string, string>
  readonly same: SameDevices
}

/** One question's worth of reads: every candidate of a list is judged against the same hub. */
export class OfferJudge {
  private readonly targets = new Map<string, Promise<DiscoveryTarget | null>>()

  constructor(
    private readonly owners: DiscoveryOffersDeps['owners'],
    private readonly hub: Snapshot,
  ) {}

  /** `within`: the integration the operator is adding to; absent = the hub decides. */
  async judge(addonId: string, candidate: Candidate, within?: string): Promise<Verdict> {
    if (isOutdated(candidate)) {
      return { hidden: 'outdated', target: UNDECIDED, addedAs: null, own: null }
    }
    const setup = candidate.setupIntegration === true
    const own = this.ownDevice(addonId, candidate.stableId)
    const target = setup
      ? { kind: 'setup' as const }
      : await this.targetOf(addonId, candidate.integrationId ?? within)
    const hidden =
      own !== null
        ? 'own-device'
        : this.hub.origins.has(candidate.stableId)
          ? 'integration-exists'
          : target === null
            ? 'integration-gone'
            : null
    const addedAs = setup || own !== null ? null : this.addedAs({ addonId, candidate })
    return { hidden, target: target ?? UNDECIDED, addedAs, own }
  }

  private ownDevice(addonId: string, stableId: string): HubDevice | null {
    return (
      this.hub.devices.find((d) => d.stableId === stableId && isSameAddonId(d.addonId, addonId)) ??
      null
    )
  }

  /** Null: the integration named does not exist, or is not one of the addon. */
  private targetOf(addonId: string, requested?: string): Promise<DiscoveryTarget | null> {
    const key = `${addonId}\n${requested ?? ''}`
    const known = this.targets.get(key)
    if (known !== undefined) return known
    const asked = this.askTarget(addonId, requested)
    this.targets.set(key, asked)
    return asked
  }

  private async askTarget(addonId: string, requested?: string): Promise<DiscoveryTarget | null> {
    const preview = await this.owners.preview({ addonId, requested })
    switch (preview.kind) {
      case 'integration': {
        const { id, name, enabled } = preview.integration
        return { kind: 'integration', integrationId: id, name, enabled }
      }
      case 'unknown':
        return null
      case 'create':
      case 'none':
      case 'undecided':
        return preview
    }
  }

  private addedAs(find: Pick<DiscoveryProposal, 'addonId' | 'candidate'>): DiscoveryAddedAs | null {
    const { same, devices, integrationNames } = this.hub
    const seen: AddonView = same.viewOf(find)
    const match = same.deviceOf(seen)
    const device = devices.find((d) => d.deviceId === match?.deviceId)
    if (device === undefined) return null
    return {
      deviceId: device.deviceId,
      name: device.name,
      integration: integrationNames.get(device.integrationId ?? '') ?? null,
    }
  }
}

export class DiscoveryOffers {
  /** Addons already named as too old: the list is polled. */
  private readonly reportedOld = new Set<string>()

  constructor(private readonly deps: DiscoveryOffersDeps) {}

  /** The proposals to show: all of them, or what goes to one integration; or the dismissed ones. */
  async proposals(
    stored: readonly DiscoveryProposal[],
    view: { readonly integrationId?: string | undefined; readonly dismissed?: boolean | undefined },
  ): Promise<readonly OfferedProposal[]> {
    const judge = await this.open(stored)
    const judged = await Promise.all(
      stored
        .filter((p) => p.dismissed === (view.dismissed ?? false))
        .map(async (p) => ({ p, verdict: await judge.judge(p.addonId, p.candidate) })),
    )
    this.reportOutdated(
      judged.filter(({ verdict }) => verdict.hidden === 'outdated').map(({ p }) => p.addonId),
    )
    return judged
      .filter(({ verdict }) => verdict.hidden === null && isWithin(verdict, view.integrationId))
      .map(({ p, verdict: { target, addedAs } }) => ({ ...p, target, addedAs }))
  }

  /**
   * What a scan found, as it may be shown. Unlike a proposal, a device the addon already has stays,
   * marked: the operator asked what is on the network.
   */
  async scanned(
    addonId: string,
    candidates: readonly Candidate[],
    integrationId?: string,
  ): Promise<readonly OfferedCandidate[]> {
    const stored = await this.stored()
    const now = candidates.map((candidate) => ({ addonId, candidate }))
    const judge = await this.open(stored, now)
    const dismissed = new Set(
      stored
        .filter((p) => p.dismissed && isSameAddonId(p.addonId, addonId))
        .map((p) => p.candidate.stableId),
    )
    const out: OfferedCandidate[] = []
    const left: Record<string, string> = {}
    for (const candidate of candidates) {
      const verdict = await judge.judge(addonId, candidate, integrationId)
      const why = this.leftOut(candidate, verdict, dismissed, integrationId)
      if (why !== null) {
        left[candidate.stableId] = why
        continue
      }
      out.push(withVerdict(candidate, verdict))
    }
    if (Object.keys(left).length > 0) {
      this.deps.logger.info('discovery: some of what a scan found is not offered', {
        tags: { addonId },
        meta: { left },
      })
    }
    return out
  }

  /** Refuse to add what the lists do not offer. Answers the integration the candidate names. */
  async admit(
    addonId: string,
    candidate: Candidate,
    requested: string | undefined,
  ): Promise<string | undefined> {
    const { stableId } = candidate
    if (isOutdated(candidate)) {
      this.refused(addonId, stableId, 'its addon names the integration in the old way')
      throw userError(
        'system.discovery-outdated',
        { device: candidate.suggestedName },
        `"${candidate.suggestedName}" was found by an addon that is too old for this hub. Update the addon and scan again.`,
      )
    }
    if (
      requested !== undefined &&
      candidate.integrationId !== undefined &&
      requested !== candidate.integrationId
    ) {
      this.refused(addonId, stableId, 'it was found through another integration')
      throw userError(
        'system.discovery-other-integration',
        { device: candidate.suggestedName },
        `"${candidate.suggestedName}" was found through another integration and can be added to that one only.`,
      )
    }
    const judge = await this.open(await this.stored(), [{ addonId, candidate }])
    const { addedAs } = await judge.judge(addonId, candidate, requested)
    if (addedAs !== null) {
      this.refused(addonId, stableId, `it is device ${addedAs.deviceId} already`)
      const { name, integration } = addedAs
      const device = integration === null ? name : `${name} (${integration})`
      throw userError(
        'system.device-already-added',
        { device },
        `This device is already added as ${device}.`,
      )
    }
    return candidate.integrationId ?? requested
  }

  private async open(
    stored: readonly DiscoveryProposal[],
    now: readonly Pick<DiscoveryProposal, 'addonId' | 'candidate'>[] = [],
  ): Promise<OfferJudge> {
    const [devices, origins, integrations] = await Promise.all([
      this.read('devices', this.deps.devices, []),
      this.read('integration origins', this.deps.originStableIds, new Set<string>()),
      this.read('integrations', this.deps.integrations, []),
    ])
    // The provider says which of its own devices it is: not a second thing it found.
    const finds = [...stored, ...now.filter((f) => f.candidate.alreadyOnboarded !== true)]
    return new OfferJudge(this.deps.owners, {
      devices,
      origins,
      integrationNames: new Map(integrations.map((i) => [i.id, i.name])),
      same: SameDevices.of(this.deps.identities() ?? [], merged(finds)),
    })
  }

  private stored(): Promise<readonly DiscoveryProposal[]> {
    return this.read('proposals', () => this.deps.store.listReadable(), [])
  }

  private async read<T>(what: string, read: () => Promise<T>, otherwise: T): Promise<T> {
    try {
      return await read()
    } catch (err) {
      this.deps.logger.warn('discovery: not read, so nothing is hidden or refused for it', {
        meta: { what, error: errMsg(err) },
      })
      return otherwise
    }
  }

  private leftOut(
    candidate: Candidate,
    verdict: Verdict,
    dismissed: ReadonlySet<string>,
    integrationId: string | undefined,
  ): string | null {
    if (verdict.hidden !== null && verdict.hidden !== 'own-device') return verdict.hidden
    // A gateway is shown inside no integration, and the page that sets one up scans without naming one.
    if (verdict.target.kind !== 'setup' && !isWithin(verdict, integrationId)) {
      return 'other-integration'
    }
    return verdict.own === null && dismissed.has(candidate.stableId) ? 'dismissed' : null
  }

  private reportOutdated(addonIds: readonly string[]): void {
    for (const addonId of new Set(addonIds)) {
      if (this.reportedOld.has(addonId)) continue
      this.reportedOld.add(addonId)
      this.deps.logger.warn(
        'discovery: what this addon found is not offered until the addon is updated, it names the integration in the old way',
        { tags: { addonId } },
      )
    }
  }

  private refused(addonId: string, stableId: string, reason: string): void {
    this.deps.logger.warn('discovery: a found device was not added', {
      tags: { addonId },
      meta: { stableId, reason },
    })
  }
}

function isWithin({ target }: Verdict, integrationId: string | undefined): boolean {
  return (
    integrationId === undefined ||
    (target.kind === 'integration' && target.integrationId === integrationId)
  )
}

function withVerdict(candidate: Candidate, { target, addedAs, own }: Verdict): OfferedCandidate {
  const device = own === null ? addedAs : { deviceId: own.deviceId, name: own.name }
  return {
    ...candidate,
    // What a caller that knows nothing of `addedAs` reads.
    ...(device === null
      ? {}
      : {
          alreadyOnboarded: true,
          onboardedDeviceId: device.deviceId,
          onboardedName: device.name,
        }),
    target,
    addedAs,
  }
}

/** One find per addon and stable id: what is seen now, with what was read of it before. */
function merged(
  finds: readonly Pick<DiscoveryProposal, 'addonId' | 'candidate'>[],
): readonly Pick<DiscoveryProposal, 'addonId' | 'candidate'>[] {
  const byId = new Map<string, Pick<DiscoveryProposal, 'addonId' | 'candidate'>>()
  for (const find of finds) {
    const key = `${find.addonId}\n${find.candidate.stableId}`
    const before = byId.get(key)
    const identifiers = find.candidate.identifiers ?? before?.candidate.identifiers
    byId.set(key, {
      addonId: find.addonId,
      candidate: { ...find.candidate, ...(identifiers === undefined ? {} : { identifiers }) },
    })
  }
  return [...byId.values()]
}
