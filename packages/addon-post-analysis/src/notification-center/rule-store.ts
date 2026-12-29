/**
 * NcRuleStore — durable Notification Center rule set.
 *
 * Records migration (phase 2, step 24): uses `RecordKindHandle<RuleBody>`
 * over the `notification-center/rules` record kind instead of the legacy
 * `DurableLedger`. Owner stamp: `pipeline-analytics` (the hosting addon).
 *
 * ## What this store keeps from the DurableLedger era
 *
 * - In-memory mirror + write-through: a failed persist never leaves a phantom in-RAM rule.
 * - A failed `load()` NEVER clears the mirror (D130): "a cleared mirror means no rules and
 *   no notifications" is a worse failure direction than "stale rules still firing".
 * - `isLoaded()` distinguishes "store down on boot" from "hub has no rules" for every
 *   consumer that derives something destructive from an empty set (clip-retention plan,
 *   deleted-device prune, consumable threshold census).
 * - The identity-name migration (D692) still runs as a READ-ONLY pass over the mirror —
 *   mirror-only, no write back, a gallery that fails to load must never be able to rewrite
 *   a stored rule into one that matches nobody.
 * - The retired-field projection (D692 §9): `projectRawStoredRule` is called on the raw
 *   `row.data` at load time to merge `waitForEnhancement`/`groupIdleSec` → `groupingSec`
 *   into the parsed rule. The stored body is never altered; every write through this store
 *   serialises the typed rule (no retired keys), so the first explicit mutation strips them.
 * - `stripRetiredKeys` (for an explicit `clear: ['waitForEnhancement']`): since any `put()`
 *   serialises through `RuleBodySchema` (unknown keys stripped by Zod), writing the current
 *   mirror rule back is the strip. The projected `groupingSec` is preserved as an explicit
 *   field.
 *
 * ## Cross-node note
 *
 * The `rules` record kind lives in the hub's centralized settings-store, so a CRUD served on
 * one node is visible to the evaluating (post-processing) node after its periodic `load()`
 * refresh — bounded staleness, never wrongness (D8 reconcile-over-events).
 */

import { randomUUID } from 'node:crypto'
import type {
  IScopedLogger,
  NcRule,
  NcRuleClearableKey,
  NcRuleInput,
  NcRulePatch,
  RecordKindHandle,
  RecordsAccess,
} from '@dominevo/types'
import {
  isRetiredClearKey,
  NcRuleSchema,
  NcSystemEventDeliverySchema,
  normalizeNcMediaPolicy,
  withSystemEventClasses,
  withSystemEventModes,
  withStoredSystemEventForm,
} from '@dominevo/types'
import { warnLegacyAudioClassRules } from './detection-audio-guard.js'
import { warnPackageClassTrackRules } from './package-delivery-guard.js'
import { type NcRereadResult, rereadRecordRow } from './durable-reread.js'
import {
  type NcGroupingRepair,
  type NcRetiredFieldProjection,
  projectRawStoredRule,
  stripStoredKeys,
} from './rule-retired-fields.js'
import { staleIdsDropped, storedTags } from './rule-tags.js'
import { ncRecordKinds, type RuleBody } from './record-kinds.js'
import { withCurrentCommandActions } from './rule-command-actions.js'
import { patchedMedia, withoutEmptyPrimaryCameras } from './primary-camera.js'
import { withCurrentCommandOutcomes } from './rule-command-outcomes.js'
import { withoutLegacyActions } from './rule-legacy-actions.js'
import { storedMediaPatch } from './rule-media-conversion.js'
import { mergedConditions } from './service-value-merge.js'

/**
 * @durable class=config owner=pipeline-analytics
 *   write="an operator creates, edits, enables/disables a rule or opts a target out of it; nothing writes on the evaluation path"
 *   retention="none — a row goes only when the operator deletes the rule. Bounded by the rule set a human is willing to author."
 */
export const NC_RULES_COLLECTION = 'notification-center:rules'

/** Query cap — the rule set is operator-authored and tiny; a generous ceiling. */
const LOAD_LIMIT = 10_000

/** A projection `fromRecord` made, handed to whoever can log it (`fromRecord` has no logger). */
type NcProjectedRule = Extract<NcRetiredFieldProjection, { readonly kind: 'projected' }>
type NcProjectionSink = (ruleId: string, projection: NcProjectedRule) => void
type NcRepairedGrouping = Extract<NcGroupingRepair, { readonly kind: 'repaired' }>
type NcGroupingRepairSink = (ruleId: string, repair: NcRepairedGrouping) => void
type NcClassWideningSink = (ruleId: string, before: NcRule, after: NcRule) => void
type NcCommandActionsSink = (ruleId: string, before: NcRule, after: NcRule) => void
type NcRetiredClearKey = Extract<NcRuleClearableKey, 'waitForEnhancement' | 'groupIdleSec'>
type NcStoredClearKey = Exclude<NcRuleClearableKey, NcRetiredClearKey>

/**
 * Parse a raw body object (as returned from storage — may contain retired keys)
 * into an `NcRule` applying the legacy field projection.
 */
function bodyToRule(
  id: string,
  raw: RuleBody,
  onProjection?: NcProjectionSink,
  onGroupingRepair?: NcGroupingRepairSink,
): NcRule | null {
  const parsed = parseStoredRule(id, raw, onProjection, onGroupingRepair)
  return parsed.ok ? parsed.rule : null
}

/** A stored row parsed, or the first reason it could not be — so a skip can be NAMED. */
type NcStoredRuleParse =
  | { readonly ok: true; readonly rule: NcRule }
  | { readonly ok: false; readonly reason: string }

function parseStoredRule(
  id: string,
  raw: Readonly<Record<string, unknown>>,
  onProjection?: NcProjectionSink,
  onGroupingRepair?: NcGroupingRepairSink,
  onClassWidening?: NcClassWideningSink,
  onLegacyActions?: (ruleId: string) => void,
  onCommandActions?: NcCommandActionsSink,
): NcStoredRuleParse {
  const projected = projectRawStoredRule(raw)
  const { projection, groupingRepair } = projected
  const legacy = withoutLegacyActions(projected.candidate)
  if (legacy.dropped) onLegacyActions?.(id)
  const parsed = NcRuleSchema.safeParse({
    ...(withCurrentCommandOutcomes(legacy.candidate) as object),
    id,
  })
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const reason =
      issue === undefined ? 'invalid' : `${issue.path.join('.') || '(root)'}: ${issue.message}`
    return { ok: false, reason }
  }
  if (projection.kind === 'projected') onProjection?.(id, projection)
  if (groupingRepair.kind === 'repaired') onGroupingRepair?.(id, groupingRepair)
  const current = withCurrentCommandActions(parsed.data)
  if (current !== parsed.data) onCommandActions?.(id, parsed.data, current)
  const media = withNormalizedMedia(withConvertedMedia(current, raw['media']))
  const widened = withSystemEventClasses(media)
  if (widened !== media) onClassWidening?.(id, media, widened)
  return { ok: true, rule: withSystemEventModes(widened) }
}

/**
 * D906: what a rule is stored as — its media policy normalised (D897) and, on an
 * INSTANT system rule, every paired class it touches completed with both
 * edges. Applied on every WRITE; the load applies the same through
 * {@link parseStoredRule}, which also says once that it widened a rule.
 */
function normalizeStoredRule(rule: NcRule): NcRule {
  return withNormalizedTags(withStoredSystemEventForm(withNormalizedMedia(rule)))
}

/**
 * D1054: a rule's tags as stored — trimmed and deduplicated case-insensitively,
 * and an empty list dropped, so "no tags" has one spelling (the key absent).
 * A rule that never carried tags is returned by identity: nothing is added.
 */
function withNormalizedTags(rule: NcRule): NcRule {
  if (rule.tags === undefined) return rule
  const { tags, tagIds, ...rest } = rule
  return { ...rest, ...storedTags(tags, tagIds) }
}

/** A stored row the load could not parse: which rule, and the first reason. */
export interface NcSkippedRuleRow {
  readonly ruleId: string
  readonly name: string | null
  readonly reason: string
}

/** At most this many skipped rows are NAMED in the WARN line; the count is always whole. */
const SKIPPED_ROWS_NAMED_MAX = 10

/**
 * D1249: the picture choice a raw stored `media` meant, on the parsed rule. The parse already
 * dropped the retired keys; only what they meant is left to apply.
 */
function withConvertedMedia(rule: NcRule, rawMedia: unknown): NcRule {
  const image = storedMediaPatch(rawMedia, rule)?.image
  return image === undefined ? rule : { ...rule, media: { ...rule.media, image } }
}

/**
 * The rule with a picture mode its kind can honour (`normalizeNcMediaPolicy`), on LOAD and on every
 * WRITE. An absent choice stays absent.
 */
function withNormalizedMedia(rule: NcRule): NcRule {
  return { ...rule, media: withoutEmptyPrimaryCameras(normalizeNcMediaPolicy(rule.media, rule)) }
}

export interface NcRuleStoreRecordsDeps {
  readonly kind: RecordKindHandle<RuleBody>
  readonly logger: IScopedLogger
  readonly now?: () => number
  readonly newId?: () => string
  readonly identityIdsByName?: () => Promise<ReadonlyMap<string, string>>
}

export type NcRuleStoreDeps = NcRuleStoreRecordsDeps

/**
 * Resolve display names to gallery ids inside one rule's identity conditions.
 *
 * NON-DESTRUCTIVE and IDEMPOTENT, in that order of importance:
 *
 *  - a value the map answers for becomes the id;
 *  - a value it does not answer for is LEFT AS IT STANDS, not dropped. It is
 *    either already an id (the second load of a migrated rule, and every load
 *    after that), or a name the gallery no longer holds — and a rule whose
 *    scope silently shrank is exactly the failure this repo keeps paying for.
 *    The engine's name leg keeps such a value matching what it always matched;
 *    the caller reports it once.
 *  - nothing is written back. The migration is a READ projection, so a gallery
 *    that failed to load, or loaded empty, cannot rewrite a rule into one that
 *    matches nobody. The stored rule keeps the operator's words forever.
 *
 * Returns the rule unchanged (by identity) when nothing resolved, so `load`
 * can tell a migrated rule from an untouched one without comparing.
 */
export function migrateIdentityNames(
  rule: NcRule,
  idsByName: ReadonlyMap<string, string>,
): { readonly rule: NcRule; readonly unresolved: readonly string[] } {
  const identities = rule.conditions.identities
  const excluded = rule.conditions.identitiesExclude
  if (identities === undefined && excluded === undefined) return { rule, unresolved: [] }
  const unresolved: string[] = []
  const known = new Set(idsByName.values())
  const resolve = (values: readonly string[]): string[] =>
    values.map((value) => {
      if (known.has(value)) return value
      const id = idsByName.get(value.trim().toLowerCase())
      if (id !== undefined) return id
      unresolved.push(value)
      return value
    })
  const nextIdentities = identities !== undefined ? resolve(identities) : undefined
  const nextExcluded = excluded !== undefined ? resolve(excluded) : undefined
  const changed =
    (nextIdentities !== undefined && !sameList(identities ?? [], nextIdentities)) ||
    (nextExcluded !== undefined && !sameList(excluded ?? [], nextExcluded))
  if (!changed) return { rule, unresolved }
  return {
    rule: {
      ...rule,
      conditions: {
        ...rule.conditions,
        ...(nextIdentities !== undefined ? { identities: nextIdentities } : {}),
        ...(nextExcluded !== undefined ? { identitiesExclude: nextExcluded } : {}),
      },
    },
    unresolved,
  }
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

export class NcRuleStore {
  private readonly byId = new Map<string, NcRule>()
  /** The last update of each rule that is still being written. */
  private readonly updates = new Map<string, Promise<NcRule>>()
  private readonly kind: RecordKindHandle<RuleBody>
  private readonly logger: IScopedLogger
  private readonly now: () => number
  private readonly newId: () => string
  private readonly identityIdsByName?: () => Promise<ReadonlyMap<string, string>>
  /** Rows the last successful {@link load} skipped; `null` before one succeeded. */
  private skipped: readonly NcSkippedRuleRow[] | null = null
  /** Has a {@link load} ever completed? See the note there. */
  private loaded = false
  /** Legacy detection rules naming sounds already reported (D690) — once each. */
  private readonly audioClassWarned = new Set<string>()
  private readonly packageTrackWarned = new Set<string>()
  /**
   * Projections made since the last {@link load} drained them, latest per rule.
   * Bounded by the rule set: it is keyed by rule id and emptied on every load.
   */
  private readonly pendingProjections = new Map<string, NcProjectedRule>()
  private readonly legacyActionsLogged = new Set<string>()
  /** Rules whose projection was already logged in this process (D692 §9) — once each. */
  private readonly projectionLogged = new Set<string>()
  /** Rules whose out-of-range `groupingSec` repair was already logged — once each. */
  private readonly groupingRepairLogged = new Set<string>()
  /** Rules whose class widening (D906) was already logged — once each. */
  private readonly classWideningLogged = new Set<string>()
  private readonly deliveryNormalisedLogged = new Set<string>()
  private readonly commandActionsLogged = new Set<string>()

  constructor(deps: NcRuleStoreDeps) {
    this.logger = deps.logger
    this.now = deps.now ?? ((): number => Date.now())
    this.newId = deps.newId ?? ((): string => randomUUID())
    if (deps.identityIdsByName !== undefined) this.identityIdsByName = deps.identityIdsByName
    this.kind = deps.kind
  }

  static of(
    records: Pick<RecordsAccess, 'kind'>,
    logger: IScopedLogger,
    now?: () => number,
    newId?: () => string,
    identityIdsByName?: () => Promise<ReadonlyMap<string, string>>,
  ): NcRuleStore {
    return new NcRuleStore({
      kind: records.kind(ncRecordKinds['rules']),
      logger,
      now,
      newId,
      identityIdsByName,
    })
  }

  /**
   * (Re)hydrate the FULL rule set from the store — called at boot and on the
   * periodic refresh tick (cross-node CRUD staleness bound).
   *
   * A row whose JSON no longer validates is skipped and counted at WARN.
   * **A failed read keeps the rule set already in memory** — a cleared mirror
   * means no rules and no notifications, which is worse than stale rules.
   *
   * The retired-field projection is applied per-row by `bodyToRule`; the
   * identity migration runs as a separate pass over the mirror.
   *
   * The identity migration runs as a pass over the rows returned:
   * mirror-only, no write. See {@link migrateIdentityIds}.
   */
  async load(): Promise<void> {
    try {
      const { records } = await this.kind.query({ limit: LOAD_LIMIT })
      const next = new Map<string, NcRule>()
      const skippedRows: NcSkippedRuleRow[] = []
      for (const row of records) {
        const parsed = parseStoredRule(
          row.id,
          row.data,
          (ruleId, projection) => {
            this.pendingProjections.set(ruleId, projection)
          },
          (ruleId, repair) => this.logGroupingRepair(ruleId, repair),
          (ruleId, before, after) => this.logClassWidening(ruleId, before, after),
          (ruleId) => this.logLegacyActions(ruleId),
          (ruleId, before, after) => this.logCommandActions(ruleId, before, after),
        )
        if (parsed.ok)
          this.logDeliveryNormalised(row.id, row.data['systemEventDelivery'], parsed.rule)
        if (!parsed.ok) {
          const name = row.data['name']
          skippedRows.push({
            ruleId: row.id,
            name: typeof name === 'string' ? name : null,
            reason: parsed.reason,
          })
          continue
        }
        next.set(row.id, parsed.rule)
      }
      this.byId.clear()
      for (const [id, rule] of next) this.byId.set(id, rule)
      this.skipped = skippedRows
      if (skippedRows.length > 0) {
        // A skipped row is a rule that silently stops notifying: name it and say why.
        this.logger.warn('notification rule rows skipped as malformed', {
          meta: {
            skipped: skippedRows.length,
            rows: skippedRows.slice(0, SKIPPED_ROWS_NAMED_MAX),
          },
        })
      }
      this.loaded = true
    } catch (err) {
      this.logger.warn('notification rules load failed — keeping rules already in memory', {
        meta: { error: String(err), rules: this.byId.size },
      })
    }
    this.logPendingProjections()
    // A detection rule stored naming a sound (before D690) is KEPT — it loads
    // and fires as it always did — and reported once, with its id.
    for (const id of warnLegacyAudioClassRules(
      [...this.byId.values()],
      this.audioClassWarned,
      this.logger,
    )) {
      this.audioClassWarned.add(id)
    }
    for (const id of warnPackageClassTrackRules(
      [...this.byId.values()],
      this.packageTrackWarned,
      this.logger,
    )) {
      this.packageTrackWarned.add(id)
    }
    this.logger.debug('notification rules loaded', { meta: { rules: this.byId.size } })
  }

  /** Say, once per process per rule, that an instant rule was read as its whole class (D906). */
  private logClassWidening(ruleId: string, before: NcRule, after: NcRule): void {
    if (this.classWideningLogged.has(ruleId)) return
    this.classWideningLogged.add(ruleId)
    const had = new Set(before.conditions.systemEvent?.kinds ?? [])
    this.logger.info('instant system rule read as its whole event class — both edges', {
      meta: {
        ruleId,
        rule: after.name,
        added: (after.conditions.systemEvent?.kinds ?? []).filter((kind) => !had.has(kind)),
      },
    })
  }

  /** Say, once per process per rule, that a retired "Run for" command was read as today's (D1315). */
  private logCommandActions(ruleId: string, before: NcRule, after: NcRule): void {
    if (this.commandActionsLogged.has(ruleId)) return
    this.commandActionsLogged.add(ruleId)
    this.logger.info('rule names a retired "Run for" command — read as the commands it is now', {
      meta: {
        ruleId,
        rule: after.name,
        from: before.conditions.systemEvent?.commandActions,
        to: after.conditions.systemEvent?.commandActions,
      },
    })
  }

  /** Say, once per process per rule, that a legacy delivery was read in the `modes` shape (D1019). */
  private logDeliveryNormalised(ruleId: string, stored: unknown, rule: NcRule): void {
    if (rule.systemEventDelivery?.mode !== 'modes' || this.deliveryNormalisedLogged.has(ruleId))
      return
    const storedMode = NcSystemEventDeliverySchema.safeParse(stored)
    if (storedMode.success && storedMode.data.mode === 'modes') return
    this.deliveryNormalisedLogged.add(ruleId)
    this.logger.info('system rule delivery read in the modes shape', {
      meta: { ruleId, rule: rule.name, delivery: rule.systemEventDelivery },
    })
  }

  /** Say, once per process per rule, that its pre-Actions `actions` block waits for the migration. */
  private logLegacyActions(ruleId: string): void {
    if (this.legacyActionsLogged.has(ruleId)) return
    this.legacyActionsLogged.add(ruleId)
    this.logger.warn(
      'rule carries rule actions in the pre-Actions shape — it notifies, its actions wait for the migration',
      { meta: { ruleId } },
    )
  }

  /** Say, once per process per rule, that an out-of-range stored `groupingSec` was repaired. */
  private logGroupingRepair(ruleId: string, repair: NcRepairedGrouping): void {
    if (this.groupingRepairLogged.has(ruleId)) return
    this.groupingRepairLogged.add(ruleId)
    this.logger.warn('rule carries an out-of-range groupingSec — repaired on read', {
      meta: { ruleId, from: repair.from, to: repair.to },
    })
  }

  /** Log, once per process per rule, what `bodyToRule` projected from a retired field. */
  private logPendingProjections(): void {
    for (const [ruleId, projection] of this.pendingProjections) {
      if (this.projectionLogged.has(ruleId)) continue
      this.projectionLogged.add(ruleId)
      this.logger.info('rule carries a retired delivery field — projected', {
        meta: {
          ruleId,
          from: projection.from,
          dropped: projection.dropped,
          ...(projection.groupingSec !== undefined ? { groupingSec: projection.groupingSec } : {}),
        },
      })
    }
    this.pendingProjections.clear()
  }

  /**
   * Write back, once, the stored rules that still name a retired picture choice (D1249,
   * `rule-media-conversion.ts`). The patch touches `media` alone and is refused when the row moved
   * since it was read, so an edit made meanwhile wins. A row that cannot be written keeps its old
   * body: it reads right on every load, and the next boot tries again. Never throws.
   */
  async convertStoredMedia(): Promise<void> {
    let converted = 0
    try {
      const { records } = await this.kind.query({ limit: LOAD_LIMIT })
      for (const row of records) {
        const parsed = parseStoredRule(row.id, row.data)
        // A row the load skipped is named there; its body is left as it is.
        if (!parsed.ok) continue
        const patch = storedMediaPatch(row.data['media'], parsed.rule)
        if (patch === null) continue
        try {
          await this.kind.patch(row.id, { media: patch }, { ifRev: row.rev })
          converted += 1
        } catch (err) {
          this.logger.warn(
            'stored rule picture choice not converted — it is read right meanwhile',
            {
              meta: { ruleId: row.id, error: String(err) },
            },
          )
        }
      }
    } catch (err) {
      this.logger.warn('stored rule picture choices not converted — the rules could not be read', {
        meta: { error: String(err) },
      })
    }
    if (converted === 0) return
    this.logger.info('stored rules converted to the clean picture choices', {
      meta: { rules: converted },
    })
  }

  /**
   * The identity NAME→ID migration, split out of {@link load} on 2026-08-19:
   * `readIdentityIds` reaches the identity gallery, and at boot that single
   * read cost 119 s — 74 s more than every other start() read combined —
   * while buying only an ENRICHMENT: the engine still matches by name (it
   * keeps that leg precisely for the gallery-cannot-answer case below). It
   * now runs as a back-fill phase; the rename-immunity ids arrive seconds
   * later instead of gating the intake.
   */
  async migrateIdentityIds(): Promise<void> {
    const rules = [...this.byId.values()]
    const idsByName = await this.readIdentityIds()
    let migrated = 0
    const unresolved = new Set<string>()
    for (const rule of rules) {
      const result = migrateIdentityNames(rule, idsByName)
      for (const name of result.unresolved) unresolved.add(name)
      if (result.rule === rule) continue
      migrated += 1
      this.byId.set(rule.id, result.rule)
    }
    if (migrated > 0) {
      this.logger.info('notification rules migrated identity names to ids', {
        meta: { identitiesResolvedToIds: migrated },
      })
    }
    if (unresolved.size > 0) {
      this.logger.info('notification rules name identities the gallery does not know', {
        meta: { names: [...unresolved].join(', ') },
      })
    }
  }

  /**
   * The name→id map, lower-cased, or EMPTY when there is none to be had.
   *
   * Empty is the safe answer and the only one: `migrateIdentityNames` resolves
   * nothing from an empty map and leaves every rule as the operator wrote it.
   * A gallery read that throws must never be able to change what a rule matches.
   */
  private async readIdentityIds(): Promise<ReadonlyMap<string, string>> {
    if (this.identityIdsByName === undefined) return new Map()
    try {
      return await this.identityIdsByName()
    } catch (err) {
      this.logger.debug('identity gallery read failed — rules left unmigrated', {
        meta: { error: String(err) },
      })
      return new Map()
    }
  }

  list(): readonly NcRule[] {
    return [...this.byId.values()].toSorted((a, b) => b.updatedAt - a.updatedAt)
  }

  listEnabled(delivery: NcRule['delivery']): readonly NcRule[] {
    return this.list().filter((r) => r.enabled && r.delivery === delivery)
  }

  /**
   * Whether the rule set in memory is an ANSWER about this hub.
   *
   * False until the first successful load. A consumer that derives something
   * DESTRUCTIVE from an empty rule set (the clip-retention plan drops a
   * camera's ring) must ask this first: before the first load the empty list
   * is not a fact, and a failed load leaves whatever was already mirrored.
   */
  /**
   * The rows the last SUCCESSFUL load could not parse — `null` until one has
   * succeeded, so "not read yet" never reads as "nothing broken" (D315).
   */
  skippedRows(): readonly NcSkippedRuleRow[] | null {
    return this.skipped
  }

  isLoaded(): boolean {
    return this.loaded
  }

  get(ruleId: string): NcRule | null {
    return this.byId.get(ruleId) ?? null
  }

  /**
   * Re-read ONE rule from the durable store into the mirror, for a writer
   * that must not act on a mirror a reload tick stale (the deleted-device
   * prune). Throws on a failed read; see `durable-reread.ts`.
   */
  reread(ruleId: string): Promise<NcRereadResult<NcRule>> {
    return rereadRecordRow(this.kind, this.byId, ruleId, (id, data) => bodyToRule(id, data))
  }

  /**
   * Rules visible to `userId`: their OWN personal rules (`ownerUserId ===
   * userId`) plus every admin/global rule (`ownerUserId` absent). Never
   * another user's personal rows. Newest-first (inherits {@link list}).
   *
   * The caller identity is server-derived; an absent/undefined caller must be
   * resolved to a fail-closed value by the bridge action BEFORE calling here —
   * this store never treats a missing caller as admin/global.
   */
  listForOwner(userId: string): readonly NcRule[] {
    return this.list().filter((r) => r.ownerUserId === undefined || r.ownerUserId === userId)
  }

  /** Create a new rule. `createdBy` is the SERVER-injected caller userId. */
  async create(input: NcRuleInput, createdBy: string): Promise<NcRule> {
    const now = this.now()
    const rule: NcRule = normalizeStoredRule({
      ...input,
      conditions: mergedConditions(input.conditions, undefined),
      id: this.newId(),
      createdBy,
      createdAt: now,
      updatedAt: now,
      disabledTargetIds: [],
    })
    await this.write(rule)
    return rule
  }

  /**
   * Apply a partial patch. Immutable: returns the NEW rule object.
   *
   * `clear` names optional fields to REMOVE before the merge — an omitted key
   * keeps its stored value, so this is how an editor empties one. Setting and
   * clearing the same key is a contradiction and is refused rather than
   * resolved by ordering.
   *
   * A RETIRED key (D692 §2.3) cannot take the typed-patch path: it is stripped
   * by writing the current mirror rule back (which serialises through
   * `RuleBodySchema`, omitting retired keys), and then the remaining typed patch
   * is applied. A clear naming only retired keys, with nothing to patch, stops there.
   *
   * `assertMayReplace` throws when the stored rule may not be replaced by this patch: asked here,
   * about the row as it is now, because a caller judged an earlier one and then waited. The updates
   * of one rule therefore run one after the other.
   */
  update(
    ruleId: string,
    patch: NcRulePatch,
    clear: readonly NcRuleClearableKey[] = [],
    assertMayReplace: (stored: NcRule) => void = () => undefined,
  ): Promise<NcRule> {
    const replace = (): Promise<NcRule> => this.replace(ruleId, patch, clear, assertMayReplace)
    const before = this.updates.get(ruleId)
    const update = before === undefined ? replace() : before.then(replace, replace)
    this.updates.set(ruleId, update)
    const done = (): void => {
      if (this.updates.get(ruleId) === update) this.updates.delete(ruleId)
    }
    update.then(done, done)
    return update
  }

  private async replace(
    ruleId: string,
    patch: NcRulePatch,
    clear: readonly NcRuleClearableKey[],
    assertMayReplace: (stored: NcRule) => void,
  ): Promise<NcRule> {
    const existing = this.byId.get(ruleId)
    if (!existing) throw new Error(`notification rule not found: ${ruleId}`)
    assertMayReplace(existing)
    const retired: NcRetiredClearKey[] = []
    const stored: NcStoredClearKey[] = []
    for (const key of clear) {
      if (isRetiredClearKey(key)) retired.push(key)
      else stored.push(key)
    }
    const conflict = stored.find((key) => patch[key] !== undefined)
    if (conflict !== undefined) {
      throw new Error(`notification rule patch both sets and clears '${conflict}'`)
    }
    const base =
      retired.length > 0 ? await this.stripRetiredKeys(ruleId, retired, existing) : existing
    const patchIsEmpty = Object.values(patch).every((value) => value === undefined)
    if (retired.length > 0 && stored.length === 0 && patchIsEmpty) return base
    const cleared = new Set<string>(stored)
    const kept = Object.fromEntries(Object.entries(base).filter(([key]) => !cleared.has(key)))
    const candidate = {
      ...kept,
      ...patch,
      ...(patch.conditions === undefined
        ? {}
        : { conditions: mergedConditions(patch.conditions, base.conditions) }),
      ...(patch.media === undefined ? {} : { media: patchedMedia(patch.media, base.media) }),
      ...staleIdsDropped(patch),
      id: existing.id,
      createdBy: existing.createdBy,
      createdAt: existing.createdAt,
      updatedAt: this.now(),
    }
    // Re-validate the merged object so a patch can never persist a rule
    // that would be skipped at the next load.
    const updated = normalizeStoredRule(NcRuleSchema.parse(candidate))
    await this.write(updated)
    return updated
  }

  /**
   * Strip named retired keys from the STORED row (D692 §2.3).
   *
   * `put` the typed body (Zod already omits unknown keys); drop `groupingSec`
   * from the mirror when no remaining retired source would project it.
   *
   * A clear that names only keys absent from the stored row is a no-op (no write).
   * A failed write THROWS.
   */
  private async stripRetiredKeys(
    ruleId: string,
    keys: readonly NcRetiredClearKey[],
    existing: NcRule,
  ): Promise<NcRule> {
    this.logger.debug('stripping retired keys from rule', {
      meta: { ruleId, keys },
    })
    try {
      return await this.stripRetiredKeysRecords(ruleId, keys, existing)
    } catch (err) {
      this.logger.warn('failed to strip retired key(s) from rule', {
        meta: { ruleId, keys, error: String(err) },
      })
      throw err instanceof Error ? err : new Error(String(err))
    }
  }

  private async stripRetiredKeysRecords(
    ruleId: string,
    keys: readonly NcRetiredClearKey[],
    existing: NcRule,
  ): Promise<NcRule> {
    const row = await this.kind.get(ruleId)
    if (row === null) return existing
    // The named keys live on the RAW row: the typed parse strips them, so asking the
    // parse found nothing to clear and the row kept the key it was told to lose.
    const remaining = stripStoredKeys(row.data, keys)
    if (remaining === null) return existing
    // What the row means WITHOUT those keys: a retired key left behind (the other one)
    // still carries its window, a cleared one no longer does. Reading the leftovers off
    // the typed mirror kept the cleared key's window, or dropped the other key's.
    // The row is read as the load reads it: every projection, or the write would put back an old form.
    const parsed = parseStoredRule(ruleId, remaining)
    if (!parsed.ok) return existing
    const next = normalizeStoredRule(parsed.rule)
    // A records body cannot hold a retired key (the kind's schema strips it on write), so
    // the window the remaining key carries is stored as the explicit `groupingSec`.
    const { id: _omit, ...data } = next
    await this.kind.put({ id: ruleId, data })
    this.byId.set(ruleId, next)
    return next
  }

  async setEnabled(ruleId: string, enabled: boolean): Promise<NcRule> {
    return this.update(ruleId, { enabled })
  }

  /**
   * Replace a rule's tags (D1054) — a patch naming ONLY `tags`, so every other
   * field keeps its stored value. `[]` clears them.
   */
  async setTags(
    ruleId: string,
    tags: readonly string[],
    tagIds?: readonly string[],
  ): Promise<NcRule> {
    return this.update(ruleId, {
      tags: [...tags],
      ...(tagIds === undefined ? {} : { tagIds: [...tagIds] }),
    })
  }

  /**
   * Per-target opt-out toggle for a rule. `enabled: false` suppresses the
   * target for THIS rule at send time; `true` re-enables it. Idempotent per
   * target (a `Set` dedups; removing an absent id is a no-op). Throws when the
   * rule id is unknown.
   *
   * OWNERSHIP: this store applies the toggle unconditionally — the owner-only
   * restriction ("only a target's owner may opt it out") is enforced by the
   * `nc.setRuleTargetEnabled` bridge action, which resolves the fail-closed
   * caller and validates target ownership before calling here.
   */
  async setRuleTargetEnabled(ruleId: string, targetId: string, enabled: boolean): Promise<NcRule> {
    const existing = this.byId.get(ruleId)
    if (!existing) throw new Error(`notification rule not found: ${ruleId}`)
    const next = new Set(existing.disabledTargetIds)
    if (enabled) next.delete(targetId)
    else next.add(targetId)
    return this.update(ruleId, { disabledTargetIds: [...next] })
  }

  /** Hot-path read for the dispatcher: is `targetId` opted out of `ruleId`? */
  isRuleTargetDisabled(ruleId: string, targetId: string): boolean {
    const rule = this.byId.get(ruleId)
    if (!rule) return false
    return rule.disabledTargetIds.includes(targetId)
  }

  /**
   * Idempotent delete — unknown ids are a no-op in RAM.
   * Deliberately throws on a failed durable delete (unlike a best-effort
   * forget): a rule the admin UI reported as deleted while the row survived
   * is a rule that keeps notifying after the operator believes they stopped it.
   */
  async delete(ruleId: string): Promise<void> {
    this.byId.delete(ruleId)
    try {
      await this.kind.delete(ruleId)
    } catch (err) {
      this.logger.warn('notification rule delete failed', {
        meta: { ruleId, error: String(err) },
      })
      throw err instanceof Error ? err : new Error(String(err))
    }
    await this.dropReplacesOf(ruleId)
  }

  /**
   * A deleted rule leaves every `replaces` list that named it (planning#1481): a link to a rule
   * that is gone would otherwise be refused the next time its owner is saved. An emptied list is
   * cleared. A failed write is logged and left: the link is inert (an unknown rule covers nothing).
   */
  private async dropReplacesOf(ruleId: string): Promise<void> {
    for (const rule of [...this.byId.values()]) {
      const links = rule.replaces
      if (links === undefined || !links.ruleIds.includes(ruleId)) continue
      const rest = links.ruleIds.filter((id) => id !== ruleId)
      try {
        if (rest.length === 0) await this.update(rule.id, {}, ['replaces'])
        else await this.update(rule.id, { replaces: { ...links, ruleIds: rest } })
      } catch (err) {
        this.logger.warn('notification rule kept a link to a deleted rule', {
          meta: { ruleId: rule.id, deleted: ruleId, error: String(err) },
        })
      }
    }
  }

  private async write(rule: NcRule): Promise<void> {
    const { id, ...body } = rule
    await this.kind.put({ id, data: body })
    this.byId.set(id, rule)
  }
}
