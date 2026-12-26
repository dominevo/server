/**
 * The search for TVs behind the "Play on" sheet (planning#1541): the discovery proposals (D994) of
 * the providers that look for TVs, limited to the ones that answered the last search.
 *
 * Nothing is stored here: a search records what it found as proposals, and a read filters them by
 * when they were last seen. One TV found by two add-ons is one entry, and a TV that is a device
 * already is none, when their identifiers prove it (`SameDevices`); in doubt both are shown.
 */
import {
  type AddFoundTvRefusal,
  type AddFoundTvResult,
  DeviceType,
  type DiscoveryProposal,
  errMsg,
  type FoundTv,
  type IScopedLogger,
  type OfferedProposal,
  readErrorI18n,
  type TvProviderAvailability,
  type TvSearch,
} from '@dominevo/types'
import {
  type DiscoveryOrchestratorDeps,
  discoverProviders,
  type ProviderDiscoveryOutcome,
} from './discovery-orchestrator.js'
import type { DiscoveryProposalStore } from './discovery-proposal-store.js'
import { type AddonView, type DeclaredDevice, SameDevices } from './same-device.js'
import type { TvProviderCensus, TvProviders } from './tv-providers.js'

/** Past this an answer says nothing of what is on the network now. */
export const TV_SEARCH_FRESH_MS: number = 5 * 60_000
/** A search that is not over by then has failed: it must not read as running for ever. */
export const TV_SEARCH_DEADLINE_MS: number = 120_000

/** A device a film can be played on. */
export type KnownTv = DeclaredDevice

export interface TvSearchDeps {
  readonly store: Pick<DiscoveryProposalStore, 'observe' | 'listReadable' | 'mark'>
  readonly orchestrator: DiscoveryOrchestratorDeps
  readonly providers: Pick<TvProviders, 'census' | 'stateOf'>
  /** The proposals as the operator is offered them. */
  readonly offered: () => Promise<readonly OfferedProposal[]>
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
  readonly switchedOff: readonly string[]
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
  readonly switchedOff: readonly string[]
}

const IDLE: TvSearch = {
  state: 'idle',
  startedAt: null,
  finishedAt: null,
  providers: 'unknown',
  found: null,
  notSearched: [],
  switchedOff: [],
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

interface Find {
  readonly proposal: OfferedProposal
  readonly tv: AddonView
}

/** One entry per TV: a find joins the first group that holds a match. */
function groupByTv(finds: readonly Find[], all: SameDevices): readonly Find[][] {
  const groups: Find[][] = []
  for (const find of finds) {
    const [first, ...others] = groups.filter((group) =>
      group.some((other) => all.same(other.tv, find.tv)),
    )
    if (first === undefined) {
      groups.push([find])
      continue
    }
    // It may prove that two groups are one TV.
    first.push(find, ...others.flat())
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
        switchedOff: [],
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
        switchedOff: [],
      }
    } finally {
      clearTimeout(timer)
    }
    const finishedAt = this.now()
    if (result.state === 'finished') {
      this.answer = { since: startedAt, at: finishedAt, addonIds: new Set(result.searched) }
    }
    const { state, providers, notSearched, switchedOff } = result
    this.last = { state, startedAt, finishedAt, providers, notSearched, switchedOff }
    this.deps.logger.info('tv search over', {
      meta: {
        state,
        providers,
        searched: result.searched,
        notSearched,
        switchedOff,
        ms: finishedAt - startedAt,
      },
    })
  }

  private async search(): Promise<SearchResult> {
    const census = await this.deps.providers.census()
    for (const id of [...census.ready, ...census.off]) this.tvAddons.add(id)
    const providers = availabilityOf(census)
    if (this.last !== null) this.last = { ...this.last, providers }
    const since = this.deps.store.mark()
    const outcomes =
      census.ready.length === 0
        ? []
        : await discoverProviders(this.deps.orchestrator, { addonIds: census.ready })
    for (const outcome of outcomes) {
      await this.deps.store.observe(outcome.addonId, outcome.candidates, since)
    }
    const failed = outcomes.filter((o) => o.error !== null || o.scanErrors.length > 0)
    this.reportFailed(failed)
    const silent = await this.silentTvAddons(census)
    // With nobody left to search, `providers` says it.
    const off = census.ready.length > 0 ? census.off : []
    const nothingHeard =
      failed.length === outcomes.length && outcomes.every((o) => o.candidates.length === 0)
    return {
      state: nothingHeard && providers !== 'none' && providers !== 'off' ? 'failed' : 'finished',
      providers,
      searched: census.ready,
      notSearched: await this.namesOf([...failed.map((o) => o.addonId), ...silent]),
      switchedOff: await this.namesOf(off),
    }
  }

  private namesOf(addonIds: readonly string[]): Promise<readonly string[]> {
    return Promise.all(addonIds.map((id) => this.deps.addonName(id)))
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
    const seen = (await this.deps.offered()).filter(
      (p) =>
        answer.addonIds.has(p.addonId) &&
        p.lastSeenAt >= answer.since &&
        p.candidate.type === DeviceType.MediaPlayer,
    )
    if (seen.length === 0) return []
    const all = await this.allTvs()
    const finds = seen.map((proposal) => ({ proposal, tv: all.viewOf(proposal) }))
    const offered = groupByTv(finds, all)
      .filter(
        (group) =>
          !group.some(
            ({ proposal, tv }) =>
              proposal.candidate.playsVideo === false ||
              all.deviceOf(tv) !== null ||
              // A device no film can be played on, added by another add-on: the add is refused.
              proposal.addedAs !== null,
          ),
      )
      .flatMap((group) => representative(group.map((find) => find.proposal)) ?? [])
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

  /** The TVs that are devices, and the finds that are not. */
  private async allTvs(): Promise<SameDevices> {
    const [devices, proposals] = await Promise.all([
      this.deps.knownTvs(),
      this.deps.store.listReadable(),
    ])
    return SameDevices.of(devices, proposals)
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
    const all = await this.allTvs()
    const tv = all.viewOf(proposal)
    return tv.deviceId ?? all.deviceOf(tv)?.deviceId ?? null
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
