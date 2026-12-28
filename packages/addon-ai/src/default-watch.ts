/**
 * Which defaults do not work, and who is told (planning#1565).
 *
 * A default names a profile by id, and the profile can go or stop working afterwards. A caller that
 * names no profile is then answered `no-profile` and an administrator sees nothing. This is the one
 * place that decides whether a default answers (`problemOf`), and the one that tells: ONE alert per
 * default, raised by the first caller that goes unanswered because of it, closed when the default
 * works again. "Told" is a marker in `llm-meta`, so a restart tells nobody a second time.
 *
 * Nothing here is awaited by a model call, and nothing here fails one. A read that fails changes
 * nothing: it is neither a break nor a repair (D49).
 */
import type {
  Alert,
  IScopedLogger,
  LlmDefaultProblem,
  LlmDefaultSelector,
  LlmDefaultStatus,
  LlmProfile,
  RecordKindHandle,
  RecordsAccess,
} from '@dominevo/types'
import { abilityIsOn } from '@dominevo/types'
import { type AppleNodeView, withAppleVision } from './apple-profile.js'
import { type DefaultsStore, selectorKey } from './defaults-store.js'
import { appleNodeIdOf } from './kinds/provider-config.js'
import type { ProfileStore } from './profile-store.js'
import { aiRecordKinds, type LlmMetaBody } from './record-kinds.js'
import { readAllRows } from './record-pages.js'
import type { LlmPurpose } from './resolve-profile.js'

/** The slice of the alert centre this needs. */
export interface AlertsPort {
  emit(alert: Alert): Promise<void>
  complete(alertId: string): Promise<void>
}

export interface DefaultWatchDeps {
  readonly store: Pick<ProfileStore, 'list' | 'rows'>
  readonly defaults: Pick<DefaultsStore, 'list'>
  readonly logger: IScopedLogger
  readonly now: () => number
  /** The on/off switches are not known yet: an enabled profile then reads as off. */
  readonly hydrating: () => boolean
  readonly alerts?: AlertsPort
  readonly appleNodes?: AppleNodeView
}

/** What the provider, the instances and the node removal ask of the watch. */
export type DefaultGuard = Pick<
  DefaultWatch,
  'statuses' | 'requireUsable' | 'unanswered' | 'changed'
>

/** What is known of the profiles at one moment. */
interface ProfileFacts {
  /** Every stored profile, served or not: id -> name. */
  readonly names: ReadonlyMap<string, string>
  /** The profiles that run on a provider the hub has. */
  readonly served: ReadonlyMap<string, LlmProfile>
  /** Profiles on a node that has not reported yet whether it reads images. */
  readonly visionUnknown: ReadonlySet<string>
}

const MARKER_PREFIX = 'default-broken:'
const ALERT_CATEGORY = 'ai'
const AI_PROFILES_PAGE = '/system/ai?tab=profiles'

const PROBLEM_TEXT: Readonly<Record<LlmDefaultProblem, string>> = {
  missing: 'does not exist any more',
  disabled: 'is switched off',
  'not-served': 'runs on no provider this hub has',
  'no-model': 'names no model',
  'no-vision': 'cannot read images',
}

function problemOf(
  profileId: string,
  selector: LlmDefaultSelector,
  facts: ProfileFacts,
): LlmDefaultProblem | null {
  if (!facts.names.has(profileId)) return 'missing'
  const profile = facts.served.get(profileId)
  if (profile === undefined) return 'not-served'
  if (!profile.enabled) return 'disabled'
  if (profile.model.trim() === '') return 'no-model'
  const sees = abilityIsOn(profile.abilities, 'pictures')
  if ('purpose' in selector && selector.purpose === 'vision' && !sees) {
    return facts.visionUnknown.has(profileId) ? null : 'no-vision'
  }
  return null
}

function answers(selector: LlmDefaultSelector, consumer: string, purpose: LlmPurpose): boolean {
  return 'consumer' in selector ? selector.consumer === consumer : selector.purpose === purpose
}

function nameOfDefault(selector: LlmDefaultSelector): string {
  if ('consumer' in selector) return `The default model of "${selector.consumer}"`
  return selector.purpose === 'vision' ? 'The default vision model' : 'The default text model'
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class DefaultWatch {
  /** One piece of bookkeeping at a time: two calls that fail together tell once. */
  private turn: Promise<void> = Promise.resolve()

  constructor(
    private readonly markers: RecordKindHandle<LlmMetaBody>,
    private readonly deps: DefaultWatchDeps,
  ) {}

  static of(records: Pick<RecordsAccess, 'kind'>, deps: DefaultWatchDeps): DefaultWatch {
    return new DefaultWatch(records.kind(aiRecordKinds['llm-meta']), deps)
  }

  /** Every stored default, with the reason when it answers nobody. */
  async statuses(): Promise<LlmDefaultStatus[]> {
    const [defaults, facts] = await Promise.all([this.deps.defaults.list(), this.facts()])
    return this.judge(defaults, facts)
  }

  /** Throws, in words for the administrator, when `profileId` could not answer as this default. */
  async requireUsable(selector: LlmDefaultSelector, profileId: string): Promise<void> {
    const facts = await this.facts()
    const problem = problemOf(profileId, selector, facts)
    if (problem === null) return
    const name = facts.names.get(profileId) ?? profileId
    if (problem === 'disabled' && this.deps.hydrating()) {
      throw new Error(`profile "${name}" cannot be checked yet; try again in a moment`)
    }
    const why = problem === 'missing' ? 'does not exist' : PROBLEM_TEXT[problem]
    throw new Error(`profile "${name}" cannot be a default: it ${why}`)
  }

  /** A caller that named no profile was answered `no-profile`. Returns at once. */
  unanswered(consumer: string, purpose: LlmPurpose): void {
    this.enqueue(async () => {
      const { statuses, facts } = await this.review()
      const broken = statuses
        .filter((s) => s.problem !== undefined && answers(s.selector, consumer, purpose))
        // The caller's own default is asked before the one of its purpose: name that one.
        .toSorted((a, b) => Number('purpose' in a.selector) - Number('purpose' in b.selector))
      const [first] = broken
      if (first !== undefined) await this.tell(first, facts, consumer)
    })
  }

  /** A profile or a default changed: name the defaults it broke, close the alerts it repaired. */
  changed(profileId?: string): void {
    this.enqueue(async () => {
      const { statuses } = await this.review()
      const broken = statuses.filter((s) => s.problem !== undefined && s.profileId === profileId)
      if (broken.length === 0) return
      this.deps.logger.warn('an LLM profile that defaults use does not answer any more', {
        tags: { profileId },
        meta: {
          profileId,
          problem: broken[0]?.problem,
          defaults: broken.map((s) => selectorKey(s.selector)).toSorted(),
        },
      })
    })
  }

  /** The bookkeeping asked for so far is done (specs, shutdown). */
  settled(): Promise<void> {
    return this.turn
  }

  private enqueue(work: () => Promise<void>): void {
    this.turn = this.turn.then(work).catch((error: unknown) => {
      this.deps.logger.warn('the AI defaults could not be checked', {
        meta: { error: messageOf(error) },
      })
    })
  }

  private async facts(): Promise<ProfileFacts> {
    const [rows, profiles] = await Promise.all([this.deps.store.rows(), this.deps.store.list()])
    const nodes = this.deps.appleNodes
    const unreported = (profile: LlmProfile): boolean => {
      const nodeId = appleNodeIdOf(profile)
      if (nodeId === null) return false
      const state = nodes?.get(nodeId)?.state
      return state === undefined || state === 'unknown'
    }
    return {
      visionUnknown: new Set(profiles.filter(unreported).map((p) => p.id)),
      names: new Map(rows.map((row) => [row.id, row.data.name])),
      served: new Map(withAppleVision(profiles, nodes).map((p) => [p.id, p])),
    }
  }

  private judge(
    defaults: Awaited<ReturnType<DefaultsStore['list']>>,
    facts: ProfileFacts,
  ): LlmDefaultStatus[] {
    return defaults.map((entry) => {
      const problem = problemOf(entry.profileId, entry.selector, facts)
      const unknown = problem === 'disabled' && this.deps.hydrating()
      return problem === null || unknown ? entry : { ...entry, problem }
    })
  }

  /** The defaults now, after closing the alert of every one that works again or was cleared. */
  private async review(): Promise<{
    readonly statuses: readonly LlmDefaultStatus[]
    readonly facts: ProfileFacts
  }> {
    const [defaults, facts] = await Promise.all([this.deps.defaults.list(), this.facts()])
    const statuses = this.judge(defaults, facts)
    // While the switches are unknown nothing is known to be repaired either.
    if (this.deps.hydrating()) return { statuses, facts }
    const broken = new Set(
      statuses.filter((s) => s.problem !== undefined).map((s) => selectorKey(s.selector)),
    )
    for (const row of await readAllRows(this.markers)) {
      if (!row.id.startsWith(MARKER_PREFIX)) continue
      const key = row.id.slice(MARKER_PREFIX.length)
      if (broken.has(key)) continue
      await this.close(row.id, key)
    }
    return { statuses, facts }
  }

  /** A close that fails keeps the marker, so the next look tries again. */
  private async close(markerId: string, key: string): Promise<void> {
    try {
      await this.deps.alerts?.complete(alertIdOf(key))
      await this.markers.delete(markerId)
      this.deps.logger.info('an AI default works again', { meta: { default: key } })
    } catch (error: unknown) {
      this.deps.logger.warn('the alert of a repaired AI default could not be closed', {
        meta: { default: key, error: messageOf(error) },
      })
    }
  }

  private async tell(
    status: LlmDefaultStatus,
    facts: ProfileFacts,
    consumer: string,
  ): Promise<void> {
    const { problem, profileId, selector } = status
    const alerts = this.deps.alerts
    if (problem === undefined) return
    const key = selectorKey(selector)
    if ((await this.markers.get(`${MARKER_PREFIX}${key}`)) !== null) return
    this.deps.logger.warn('a caller got no model because of a broken AI default', {
      meta: { consumer, default: key, profileId, problem },
    })
    if (alerts === undefined) return
    const at = this.deps.now()
    const name = facts.names.get(profileId) ?? profileId
    await alerts.emit({
      id: alertIdOf(key),
      category: ALERT_CATEGORY,
      severity: 'warning',
      title: 'An AI default does not work',
      message: `${nameOfDefault(selector)} is the profile "${name}", which ${PROBLEM_TEXT[problem]}. "${consumer}" asked for a model and got no answer, and so does everything else that uses this default. Choose another profile or repair this one.`,
      action: { label: 'Open AI profiles', href: AI_PROFILES_PAGE },
      status: 'active',
      read: false,
      createdAt: at,
      updatedAt: at,
      source: { type: 'addon', id: 'ai' },
    })
    await this.markers.put({ id: `${MARKER_PREFIX}${key}`, data: { at } })
  }
}

function alertIdOf(key: string): string {
  return `ai-default-broken:${key}`
}
