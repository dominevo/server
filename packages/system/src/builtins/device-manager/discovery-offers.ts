/**
 * What discovery offers, decided in one place (planning#1593): the list of proposals, the tab of an
 * integration, a scan, and the door that adds a device all ask {@link OfferJudge}.
 *
 *  - what the addon already has, an integration already set up, a candidate whose integration is gone
 *    and one from an addon that is too old are not offered;
 *  - what ANOTHER addon already added is shown as added and refused at the door;
 *  - where it would go is the owner rule's own answer (D1256), asked without any effect.
 *
 * A read that fails hides nothing and refuses nothing, unless the identity index proves by itself that
 * the device is another addon's: the door still has the owner rule behind it.
 * Two addons adding one device at the same time wait for each other ({@link DiscoveryOffers.adding}).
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
import {
  type DiscoveryProposalStore,
  proposalId,
  untypedIntegrationOf,
} from './discovery-proposal-store.js'
import { type Find, type RunningAdd, RunningAdds } from './running-adds.js'
import { type DeclaredDevice, isOf, provesSame, SameDevices } from './same-device.js'

type Candidate = DiscoveryProposal['candidate']

/** A device of the hub, as an answer names it. */
export interface HubDevice extends Omit<DeclaredDevice, 'identifiers'> {
  readonly name: string
  readonly integrationId: string | null
}

export interface DiscoveryOffersDeps {
  readonly store: Pick<DiscoveryProposalStore, 'listReadable' | 'linkTo' | 'mark'>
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

/** How long an add waits for another addon that is adding the same device. */
const WAIT_FOR_OTHER_ADD_MS = 30_000

/** Reads of the devices before one the index knows is taken as not there, or not readable. */
const MOST_READS = 3

/**
 * An addon from before the typed field: what it finds now is not read, and not ignored either,
 * because without the name the device would go to the default integration. Only a STORED find is read
 * with the old name ({@link DiscoveryProposalStore}).
 */
function isOutdated(candidate: Candidate): boolean {
  return untypedIntegrationOf(candidate) !== undefined
}

/** What the hub had to be asked for. */
interface HubState {
  readonly stored: readonly DiscoveryProposal[]
  /** Null: not read. */
  readonly devices: readonly HubDevice[] | null
  readonly origins: ReadonlySet<string>
  readonly integrations: readonly OwnerIntegration[]
}

interface Snapshot extends HubState {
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
    const own = this.ownDevice({ addonId, candidate })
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
    const addedAs = this.addedAs({ addonId, candidate })
    return { hidden, target: target ?? UNDECIDED, addedAs, own }
  }

  /** The integration is known to be off. */
  isOff(integrationId: string): boolean {
    return this.hub.integrations.some((i) => i.id === integrationId && !i.enabled)
  }

  private ownDevice(find: Find): HubDevice | null {
    return this.hub.devices?.find((device) => isOf(find, device)) ?? null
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

  addedAs(find: Find): DiscoveryAddedAs | null {
    const deviceId = this.deviceOf(find)
    const device = this.hub.devices?.find((d) => d.deviceId === deviceId)
    if (device === undefined) return null
    const integration = this.hub.integrations.find((i) => i.id === device.integrationId)
    return { deviceId: device.deviceId, name: device.name, integration: integration?.name ?? null }
  }

  /** The index knows it as a device of another addon that was not among the devices when they were read. */
  isNewer(find: Find): boolean {
    const deviceId = this.deviceOf(find)
    return deviceId !== null && !this.hub.devices?.some((d) => d.deviceId === deviceId)
  }

  /** The index proves that another addon has it, and the devices, which would name it, were not read. */
  isUnreadDevice(find: Find): boolean {
    const { devices, same } = this.hub
    return devices === null && same.viewOf(find).deviceId === null && this.deviceOf(find) !== null
  }

  /**
   * The add of another addon that may be of this device: enough to wait for it. Whether it IS the
   * same is asked again when that one has ended.
   */
  rivalOf(find: Find, running: readonly RunningAdd[]): RunningAdd | null {
    const { same } = this.hub
    const view = same.viewOf(find)
    return running.find((add) => provesSame(view, same.viewOf(add.find))) ?? null
  }

  /** What another addon made of it. A gateway is set up, not added, and an own device is its addon's. */
  private deviceOf(find: Find): number | null {
    if (find.candidate.setupIntegration === true || this.ownDevice(find) !== null) return null
    const { same } = this.hub
    return same.deviceOf(same.viewOf(find))?.deviceId ?? null
  }
}

/** What became of a find. */
interface NewDevice {
  readonly find: Find
  readonly deviceId: number
  /** When it was added, as the store counts. */
  readonly since: number
}

export class DiscoveryOffers {
  private readonly adds = new RunningAdds()

  /** The links to a new device that could not be written, by proposal id. */
  private readonly unlinked = new Map<string, NewDevice>()

  constructor(private readonly deps: DiscoveryOffersDeps) {}

  /**
   * The proposals to show: all of them, or what can go to one integration; or the dismissed ones. A
   * find that names no integration can go to any of its addon that is on.
   */
  async proposals(
    stored: readonly DiscoveryProposal[],
    view: { readonly integrationId?: string | undefined; readonly dismissed?: boolean | undefined },
  ): Promise<readonly OfferedProposal[]> {
    const { integrationId } = view
    const judge = this.judgeOf(await this.ask(stored))
    // One that is off gets only what the hub would send there anyway, to say why it cannot.
    const within =
      integrationId === undefined || judge.isOff(integrationId) ? undefined : integrationId
    const judged = await Promise.all(
      stored
        .filter((p) => p.dismissed === (view.dismissed ?? false))
        .map(async (p) => ({ p, verdict: await judge.judge(p.addonId, p.candidate, within) })),
    )
    return judged
      .filter(
        ({ p, verdict }) =>
          verdict.hidden === null && isWithin(p.candidate, verdict, integrationId),
      )
      .map(({ p, verdict: { target, addedAs } }) => ({
        ...p,
        candidate: notADevice(p.candidate),
        target,
        addedAs,
      }))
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
    const judge = this.judgeOf(await this.ask(stored), now)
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
    if (Object.values(left).includes('outdated')) {
      this.deps.logger.warn(
        'discovery: what this addon found is not offered until the addon is updated, it names the integration in the old way',
        { tags: { addonId } },
      )
    }
    if (Object.keys(left).length > 0) {
      this.deps.logger.info('discovery: some of what a scan found is not offered', {
        tags: { addonId },
        meta: { left },
      })
    }
    return out
  }

  /**
   * Add a found device through `create`, which is handed the integration to put it under, or refuse:
   * one from an addon that is too old, one found through another integration than the one named, and
   * one another addon already has or is adding now. A device that was dismissed, or that became an
   * integration, is only left out of the lists: who asks for it by name gets it.
   */
  async adding<T extends { readonly device: { readonly id: number } }>(
    find: Find,
    requested: string | undefined,
    create: (integrationId: string | undefined) => Promise<T>,
  ): Promise<T> {
    const integrationId = this.integrationFor(find, requested)
    const add = await this.takeTurn(find)
    let deviceId: number | null = null
    try {
      const made = await create(integrationId)
      deviceId = made.device.id
      await this.link({ find, deviceId, since: this.deps.store.mark() })
      return made
    } finally {
      add.end(deviceId)
    }
  }

  /** The integration the candidate names, else the one asked for. */
  private integrationFor(
    { addonId, candidate }: Find,
    requested: string | undefined,
  ): string | undefined {
    const { stableId, suggestedName: device, integrationId } = candidate
    if (isOutdated(candidate)) {
      this.refused(addonId, stableId, 'its addon names the integration in the old way')
      throw userError(
        'system.discovery-outdated',
        { device },
        `"${device}" was found by an addon that is too old for this hub. Update the addon and scan again.`,
      )
    }
    if (requested !== undefined && integrationId !== undefined && requested !== integrationId) {
      this.refused(addonId, stableId, 'it was found through another integration')
      throw userError(
        'system.discovery-other-integration',
        { device },
        `"${device}" was found through another integration and can be added to that one only.`,
      )
    }
    return integrationId ?? requested
  }

  /**
   * Wait for the adds of the same device by other addons, then refuse it or open this add. Between
   * the last answer of the hub and the open there is no `await`: two adds cannot both pass.
   */
  private async takeTurn(asked: Find): Promise<RunningAdd> {
    const deadline = Date.now() + WAIT_FOR_OTHER_ADD_MS
    for (let reads = 1; ; reads++) {
      const before = this.adds.running()
      const hub = await this.ask(await this.stored())
      const find = asStored(asked, hub.stored)
      // One that ended while the hub was read counts too: what was read may be from before it.
      const running = [...new Set([...before, ...this.adds.running()])]
      const judge = this.judgeOf(hub, [...running.map((add) => add.find), find])
      const rival = judge.rivalOf(find, running)
      if (rival !== null) {
        if (!(await endsBy(rival.ended, deadline))) this.refuseBeingAdded(find)
        reads = 0
        continue
      }
      // Added while the devices were being read: read them again, to name it.
      if (judge.isNewer(find) && reads < MOST_READS) continue
      if (judge.isUnreadDevice(find)) this.refuseUnread(find)
      const addedAs = judge.addedAs(find)
      if (addedAs !== null) this.refuseAdded(find, addedAs)
      return this.adds.open(find)
    }
  }

  private refuseBeingAdded({ addonId, candidate }: Find): never {
    const { stableId, suggestedName: device } = candidate
    this.refused(addonId, stableId, 'another addon is still adding it')
    throw userError(
      'system.device-being-added',
      { device },
      `"${device}" is being added through another integration right now. Try again in a moment.`,
    )
  }

  private refuseUnread({ addonId, candidate }: Find): never {
    const { stableId, suggestedName: device } = candidate
    this.refused(addonId, stableId, 'another addon has it, and the devices could not be read')
    throw userError(
      'system.discovery-devices-unread',
      { device },
      `"${device}" seems to be added already, but the list of devices could not be read. Try again in a moment.`,
    )
  }

  private refuseAdded({ addonId, candidate }: Find, addedAs: DiscoveryAddedAs): never {
    this.refused(addonId, candidate.stableId, `it is device ${addedAs.deviceId} already`)
    const { name, integration } = addedAs
    const device = integration === null ? name : `${name} (${integration})`
    throw userError(
      'system.device-already-added',
      { device },
      `This device is already added as ${device}.`,
    )
  }

  /** The device is there whatever happens here: a link that is not written is tried again. */
  private async link(made: NewDevice): Promise<void> {
    const { find, deviceId, since } = made
    const { addonId, candidate } = find
    const id = proposalId(addonId, candidate.stableId)
    try {
      await this.deps.store.linkTo(addonId, candidate.stableId, deviceId, since)
      this.unlinked.delete(id)
    } catch (err) {
      const level = this.unlinked.has(id) ? 'debug' : 'warn'
      this.unlinked.set(id, made)
      this.deps.logger[level]('discovery: the proposal of a new device was not linked to it', {
        tags: { deviceId, addonId },
        meta: { stableId: candidate.stableId, error: errMsg(err) },
      })
    }
  }

  private async ask(stored: readonly DiscoveryProposal[]): Promise<HubState> {
    const [devices, origins, integrations] = await Promise.all([
      this.read<readonly HubDevice[] | null>('devices', this.deps.devices, null),
      this.read('integration origins', this.deps.originStableIds, new Set<string>()),
      this.read('integrations', this.deps.integrations, []),
    ])
    return { stored, devices, origins, integrations }
  }

  /** `now`: what was found, next to what is stored. Synchronous: {@link takeTurn} relies on it. */
  private judgeOf(hub: HubState, now: readonly Find[] = []): OfferJudge {
    const finds = [...hub.stored, ...now.filter(({ candidate }) => !isUnnamedDevice(candidate))]
    const devices = this.adds.complete(this.deps.identities() ?? [])
    return new OfferJudge(this.deps.owners, {
      ...hub,
      same: SameDevices.of(devices, merged(finds)),
    })
  }

  private async stored(): Promise<readonly DiscoveryProposal[]> {
    for (const made of [...this.unlinked.values()]) await this.link(made)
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
    if (verdict.target.kind !== 'setup' && !isWithin(candidate, verdict, integrationId)) {
      return 'other-integration'
    }
    return verdict.own === null && dismissed.has(candidate.stableId) ? 'dismissed' : null
  }

  private refused(addonId: string, stableId: string, reason: string): void {
    this.deps.logger.warn('discovery: a found device was not added', {
      tags: { addonId },
      meta: { stableId, reason },
    })
  }
}

/**
 * It can go to this integration. One the find names itself is known without a read; where any other
 * goes may not be known now, and then it is offered: adding it asks again.
 */
function isWithin(
  candidate: Candidate,
  { target }: Verdict,
  integrationId: string | undefined,
): boolean {
  if (integrationId === undefined) return true
  if (target.kind === 'setup') return false
  if (candidate.integrationId !== undefined) return candidate.integrationId === integrationId
  return (
    target.kind === 'undecided' ||
    (target.kind === 'integration' && target.integrationId === integrationId)
  )
}

/** The provider says it is one of its own devices and not which: not a second thing it found. */
function isUnnamedDevice({ alreadyOnboarded, onboardedDeviceId }: Candidate): boolean {
  return alreadyOnboarded === true && onboardedDeviceId === undefined
}

/** An offered proposal is no device of its addon: what it was linked to has been removed. */
function notADevice(candidate: Candidate): Candidate {
  const {
    alreadyOnboarded: _was,
    onboardedDeviceId: _id,
    onboardedName: _name,
    ...rest
  } = candidate
  return rest
}

/**
 * What is stored of it, when the caller sends back less than it was shown: the identity, and which
 * device of its addon it is. A scan does not ask this: its answer is newer than what is stored.
 */
function asStored({ addonId, candidate }: Find, stored: readonly DiscoveryProposal[]): Find {
  const before = stored.find(
    (p) => isSameAddonId(p.addonId, addonId) && p.candidate.stableId === candidate.stableId,
  )?.candidate
  const identifiers = candidate.identifiers ?? before?.identifiers
  const onboardedDeviceId = candidate.onboardedDeviceId ?? before?.onboardedDeviceId
  return {
    addonId,
    candidate: {
      ...candidate,
      ...(identifiers === undefined ? {} : { identifiers }),
      ...(onboardedDeviceId === undefined ? {} : { onboardedDeviceId }),
    },
  }
}

/** False: it had not ended by then. */
async function endsBy(ended: Promise<void>, deadline: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), Math.max(0, deadline - Date.now()))
  })
  try {
    return await Promise.race([ended.then(() => true), late])
  } finally {
    clearTimeout(timer)
  }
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
function merged(finds: readonly Find[]): readonly Find[] {
  const byId = new Map<string, Find>()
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
