/**
 * The search for TVs behind the "Play on" sheet (planning#1541): the discovery proposals (D994) of
 * the providers that look for TVs, limited to the ones that answered the last search.
 *
 * Nothing is stored here: a search records what it found as proposals, and a read filters them by
 * when they were last seen. One TV found by two add-ons is one entry, and a TV that is a device
 * already is none, when their identifiers prove it (`isProvenSame`); in doubt both are shown.
 */
import {
  type AddFoundTvRefusal,
  type AddFoundTvResult,
  type DeviceIdentifiers,
  DeviceType,
  type DiscoveryProposal,
  errMsg,
  type FoundTv,
  type IScopedLogger,
  readErrorI18n,
  type TvProviderAvailability,
  type TvSearch,
} from '@dominevo/types'
import { isProvenSame } from './device-identity-index.js'
import {
  type DiscoveryOrchestratorDeps,
  discoverProviders,
  type ProviderDiscoveryOutcome,
} from './discovery-orchestrator.js'
import type { DiscoveryProposalStore, ProposalOwnership } from './discovery-proposal-store.js'
import type { TvProviderCensus, TvProviders } from './tv-providers.js'

/** Past this an answer says nothing of what is on the network now. */
export const TV_SEARCH_FRESH_MS: number = 5 * 60_000
/** A search that is not over by then has failed: it must not read as running for ever. */
export const TV_SEARCH_DEADLINE_MS: number = 120_000

/** A device a film can be played on. */
export interface KnownTv {
  readonly deviceId: number
  readonly addonId: string
  readonly stableId: string
  readonly identifiers: DeviceIdentifiers | null
}

export interface TvSearchDeps {
  readonly store: Pick<DiscoveryProposalStore, 'observe' | 'listReadable' | 'listVisible'>
  readonly orchestrator: DiscoveryOrchestratorDeps
  readonly providers: Pick<TvProviders, 'census' | 'stateOf'>
  readonly ownership: () => Promise<ProposalOwnership>
  readonly knownTvs: () => Promise<readonly KnownTv[]>
  readonly addonName: (addonId: string) => Promise<string>
  readonly adopt: (proposal: DiscoveryProposal) => Promise<{ readonly id: number }>
  readonly logger: IScopedLogger
  readonly now?: () => number
}

interface LastSearch {
  readonly state: 'searching' | 'finished' | 'failed'
  readonly startedAt: number
  readonly finishedAt: number | null
  readonly providers: TvProviderAvailability
  readonly notSearched: readonly string[]
}

/** The last search that finished: who was asked, and since when a TV must have been seen. */
interface LastAnswer {
  readonly since: number
  readonly at: number
  readonly addonIds: ReadonlySet<string>
}

interface SearchResult {
  readonly state: 'finished' | 'failed'
  readonly providers: TvProviderAvailability
  readonly searched: readonly string[]
  readonly notSearched: readonly string[]
}

const IDLE: TvSearch = {
  state: 'idle',
  startedAt: null,
  finishedAt: null,
  providers: 'unknown',
  found: null,
  notSearched: [],
}

const REFUSAL_OF_CODE: ReadonlyMap<string, AddFoundTvRefusal> = new Map([
  ['system.device-owner-disabled', 'integration-off'],
  ['system.device-owner-unreadable', 'integration-unavailable'],
  ['system.device-owner-required', 'integration-unavailable'],
])

function availabilityOf(census: TvProviderCensus): TvProviderAvailability {
  if (census.ready.length > 0) return 'available'
  if (census.unanswered.length > 0 || !census.complete) return 'unknown'
  return census.off.length > 0 ? 'off' : 'none'
}

/** What a found TV is, from what its provider read of it. */
function identityOf(proposal: DiscoveryProposal): DeviceIdentifiers | null {
  return proposal.candidate.identifiers ?? null
}

/** One entry per TV: a find joins the first group that holds a proven match. */
function groupByTv(proposals: readonly DiscoveryProposal[]): readonly DiscoveryProposal[][] {
  const groups: DiscoveryProposal[][] = []
  for (const proposal of proposals) {
    const same = groups.filter((group) =>
      group.some((other) => isProvenSame(identityOf(other), identityOf(proposal))),
    )
    const [first, ...others] = same
    if (first === undefined) {
      groups.push([proposal])
      continue
    }
    // It may prove that two groups are one TV.
    first.push(proposal, ...others.flat())
    for (const other of others) groups.splice(groups.indexOf(other), 1)
  }
  return groups
}

/** The find that stands for its TV: one that said it plays video, then the same one every time. */
function representative(group: readonly DiscoveryProposal[]): DiscoveryProposal | undefined {
  const saysVideo = (p: DiscoveryProposal): number => (p.candidate.playsVideo === true ? 0 : 1)
  return [...group].sort((a, b) => saysVideo(a) - saysVideo(b) || (a.id < b.id ? -1 : 1))[0]
}

export class TvSearchService {
  private last: LastSearch | null = null
  private answer: LastAnswer | null = null
  private running: Promise<void> | null = null
  /** Add-ons that once said they look for TVs: missed by name when they stop answering. */
  private readonly tvAddons = new Set<string>()
  /** Adds run one after the other, so the second one sees the device the first one made. */
  private adding: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: TvSearchDeps) {}

  async start(): Promise<TvSearch> {
    if (this.running === null) {
      const startedAt = this.now()
      this.last = {
        state: 'searching',
        startedAt,
        finishedAt: null,
        providers: 'unknown',
        notSearched: [],
      }
      this.running = this.run(startedAt).finally(() => {
        this.running = null
      })
    }
    return this.read()
  }

  /** Resolves when no search runs. */
  async settled(): Promise<void> {
    await this.running
  }

  async read(): Promise<TvSearch> {
    const { last } = this
    if (last === null) return IDLE
    if (last.finishedAt !== null && this.now() - last.finishedAt > TV_SEARCH_FRESH_MS) return IDLE
    return { ...last, found: await this.found() }
  }

  add(id: string): Promise<AddFoundTvResult> {
    const turn = this.adding.then(() => this.addNow(id))
    this.adding = turn.catch(() => undefined)
    return turn
  }

  // ── The search ─────────────────────────────────────────────────────

  private async run(startedAt: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('the search took too long')), TV_SEARCH_DEADLINE_MS)
    })
    let result: SearchResult
    try {
      result = await Promise.race([this.search(), deadline])
    } catch (err) {
      this.deps.logger.warn('tv search failed', { meta: { error: errMsg(err) } })
      result = {
        state: 'failed',
        providers: this.last?.providers ?? 'unknown',
        searched: [],
        notSearched: [],
      }
    } finally {
      clearTimeout(timer)
    }
    const finishedAt = this.now()
    if (result.state === 'finished') {
      this.answer = { since: startedAt, at: finishedAt, addonIds: new Set(result.searched) }
    }
    const { state, providers, notSearched } = result
    this.last = { state, startedAt, finishedAt, providers, notSearched }
    this.deps.logger.info('tv search over', {
      meta: {
        state,
        providers,
        searched: result.searched,
        notSearched,
        ms: finishedAt - startedAt,
      },
    })
  }

  private async search(): Promise<SearchResult> {
    const census = await this.deps.providers.census()
    for (const id of [...census.ready, ...census.off]) this.tvAddons.add(id)
    const providers = availabilityOf(census)
    if (this.last !== null) this.last = { ...this.last, providers }
    const outcomes =
      census.ready.length === 0
        ? []
        : await discoverProviders(this.deps.orchestrator, { addonIds: census.ready })
    for (const outcome of outcomes) {
      await this.deps.store.observe(outcome.addonId, outcome.candidates)
    }
    const failed = outcomes.filter((o) => o.error !== null || o.scanErrors.length > 0)
    this.reportFailed(failed)
    const silent = await this.silentTvAddons(census)
    const nothingHeard =
      failed.length === outcomes.length && outcomes.every((o) => o.candidates.length === 0)
    return {
      state: nothingHeard && providers !== 'none' && providers !== 'off' ? 'failed' : 'finished',
      providers,
      searched: census.ready,
      notSearched: await Promise.all(
        [...failed.map((o) => o.addonId), ...silent].map((id) => this.deps.addonName(id)),
      ),
    }
  }

  private reportFailed(failed: readonly ProviderDiscoveryOutcome[]): void {
    for (const { addonId, error, scanErrors } of failed) {
      this.deps.logger.warn('tv search: an add-on could not search the whole network', {
        tags: { addonId },
        meta: { error, scanErrors },
      })
    }
  }

  /** Known to look for TVs, and not heard this time. Any other silent add-on is nobody's concern here. */
  private async silentTvAddons(census: TvProviderCensus): Promise<readonly string[]> {
    if (census.unanswered.length === 0) return []
    const withTvs = new Set((await this.deps.knownTvs()).map((tv) => tv.addonId))
    return census.unanswered.filter((id) => this.tvAddons.has(id) || withTvs.has(id))
  }

  // ── What it found ──────────────────────────────────────────────────

  private async found(): Promise<readonly FoundTv[] | null> {
    const { answer } = this
    if (answer === null || this.now() - answer.at > TV_SEARCH_FRESH_MS) return null
    const visible = await this.deps.store.listVisible(await this.deps.ownership())
    const seen = visible.filter(
      (p) =>
        answer.addonIds.has(p.addonId) &&
        p.lastSeenAt >= answer.since &&
        p.candidate.type === DeviceType.MediaPlayer,
    )
    if (seen.length === 0) return []
    const known = await this.knownIdentities()
    const isKnown = (p: DiscoveryProposal): boolean =>
      known.some((tv) => isProvenSame(tv.identity, identityOf(p)))
    const offered = groupByTv(seen)
      .filter((group) => !group.some((p) => p.candidate.playsVideo === false || isKnown(p)))
      .flatMap((group) => representative(group) ?? [])
    return Promise.all(offered.map((p) => this.describe(p)))
  }

  private async describe({ id, addonId, candidate }: DiscoveryProposal): Promise<FoundTv> {
    return {
      id,
      name: candidate.suggestedName,
      model: candidate.model ?? null,
      addonId,
      addonName: await this.deps.addonName(addonId),
      playsVideo: candidate.playsVideo === true ? true : null,
    }
  }

  /**
   * What the TVs that are devices are: as each device declared it, and as the network last showed it.
   * A device just added has declared nothing yet, and one that is off may have an old address.
   */
  private async knownIdentities(): Promise<
    readonly { readonly deviceId: number; readonly identity: DeviceIdentifiers }[]
  > {
    const [tvs, proposals] = await Promise.all([
      this.deps.knownTvs(),
      this.deps.store.listReadable(),
    ])
    return tvs.flatMap((tv) => {
      const proposal = proposals.find(
        (p) => p.addonId === tv.addonId && p.candidate.stableId === tv.stableId,
      )
      return [tv.identifiers, proposal === undefined ? null : identityOf(proposal)].flatMap(
        (identity) => (identity === null ? [] : [{ deviceId: tv.deviceId, identity }]),
      )
    })
  }

  // ── Adding one ─────────────────────────────────────────────────────

  private async addNow(id: string): Promise<AddFoundTvResult> {
    const proposal = (await this.deps.store.listReadable()).find((p) => p.id === id)
    if (proposal === undefined || proposal.candidate.type !== DeviceType.MediaPlayer) {
      return this.refuse(id, 'not-found')
    }
    const already = await this.deviceOf(proposal)
    if (already !== null) return { ok: true, deviceId: already, alreadyAdded: true }
    if (proposal.candidate.playsVideo === false) return this.refuse(id, 'not-found')
    switch (await this.deps.providers.stateOf(proposal.addonId)) {
      case 'other':
        return this.refuse(id, 'not-found')
      case 'off':
        return this.refuse(id, 'integration-off')
      case 'unanswered':
        return this.refuse(id, 'addon-unavailable')
      case 'ready':
        break
    }
    try {
      const device = await this.deps.adopt(proposal)
      this.deps.logger.info('found tv added', {
        tags: { deviceId: device.id, addonId: proposal.addonId },
      })
      return { ok: true, deviceId: device.id, alreadyAdded: false }
    } catch (err) {
      const code = readErrorI18n(err)?.code
      return this.refuse(id, REFUSAL_OF_CODE.get(code ?? '') ?? 'failed', errMsg(err))
    }
  }

  private async deviceOf(proposal: DiscoveryProposal): Promise<number | null> {
    const own = (await this.deps.knownTvs()).find(
      (tv) => tv.addonId === proposal.addonId && tv.stableId === proposal.candidate.stableId,
    )
    if (own !== undefined) return own.deviceId
    const same = (await this.knownIdentities()).find((tv) =>
      isProvenSame(tv.identity, identityOf(proposal)),
    )
    return same?.deviceId ?? null
  }

  private refuse(id: string, reason: AddFoundTvRefusal, error?: string): AddFoundTvResult {
    this.deps.logger.warn('found tv not added', {
      meta: { proposalId: id, reason, ...(error === undefined ? {} : { error }) },
    })
    return { ok: false, reason }
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}
