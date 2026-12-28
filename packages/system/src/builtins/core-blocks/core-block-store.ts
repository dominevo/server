/**
 * Durable storage for core blocks.
 *
 * A kernel table, not an addon's: a block is not owned by any addon — it is
 * user code the kernel runs. The name is bare for the same reason `users` and
 * `system-settings` are (the collection-namespacing guard scans
 * `packages/addon-*` only, and this is deliberately not one).
 *
 * The write path is the interesting part. **Source is never stored without
 * compiling it first.** A block that does not compile is not a broken row, it
 * is a fork failure the operator meets minutes later inside a log — so the
 * compile happens where they are still looking at the editor.
 */

import { randomUUID } from 'node:crypto'
import type {
  ComposerUnreadableBlock,
  CompositionBlockInput,
  CompositionBlockPatch,
  CoreBlock,
  CoreBlockInput,
  IScopedLogger,
  RecordKindHandle,
  RecordsAccess,
  UnitResolver,
} from '@dominevo/types'
import {
  ALL_CAPABILITY_DEFINITIONS,
  capUnitResolver,
  codeFingerprint,
  CoreBlockSchema,
  coreBlockSourceKind,
  normalizeCoreBlockWrite,
  normalizeTags,
  resolveCoreBlockEntry,
} from '@dominevo/types'
import { coreBlocksRecordKinds, type CoreBlockRowBodySchema } from './record-kinds.js'
import { fingerprintAtStart, generatedHashOf } from './recipe-device-refs.js'
import { KeyedSerialiser } from '../shared/serialise-per-key.js'
import type { z } from 'zod'

type CoreBlockRowBody = z.infer<typeof CoreBlockRowBodySchema>

/**
 * A composition block as the store keeps it: always NAMED. A customization's
 * client input carries no name — the API derives it before the store sees it (D663).
 */
export interface NamedCompositionInput extends CompositionBlockInput {
  readonly name: string
}

/**
 * @durable class=config owner=core-blocks
 *   write="`create` and `update` persist the operator's block after it compiles;
 *     `setStatus` rewrites what the runner reported (status, `lastChangedAt`,
 *     `lastError`) — so a running block is written on every state change"
 *   retention="`delete` only, when the operator removes a block. Nothing ages out,
 *     and a row whose JSON stops validating is left on disk rather than repaired.
 *     The real loss path is a `declareCollection` REBUILD — a legacy (id, data)
 *     shape, or a new PK/UNIQUE/NOT-NULL-without-default column — which drops the
 *     table and takes the operator's source code with it."
 */
import { CORE_BLOCKS_COLLECTION } from './record-kinds.js'
import { parseStoredCoreBlock } from './stored-block.js'

export { CORE_BLOCKS_COLLECTION } from './record-kinds.js'

export const CORE_BLOCKS_COLUMNS = [
  { name: 'id', type: 'TEXT' as const, primaryKey: true, notNull: true },
  { name: 'name', type: 'TEXT' as const, notNull: true },
  { name: 'enabled', type: 'BOOLEAN' as const, notNull: true },
  { name: 'updatedAt', type: 'INTEGER' as const, notNull: true },
  /** The FULL block, Zod-validated on read; the scalars above are indexed
   *  projections for the list view. */
  { name: 'block', type: 'JSON' as const, notNull: true },
] as const

export const CORE_BLOCKS_INDEXES = [
  { name: 'idx_core_blocks_enabled', columns: ['enabled'] as const },
] as const

/**
 * Rows one read asks for. A read that ANSWERS this many is not a loaded table:
 * rows past the limit would be absent, and an absent composition reads as a
 * deleted one (D49).
 */
export const CORE_BLOCKS_LOAD_LIMIT = 1_000

/**
 * What an unparseable row's `source.kind` says, or null when it cannot be told.
 * Absent means `code`, as it does for a readable row.
 */
function rawSourceKind(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null) return null
  if (!('source' in raw) || raw.source === undefined) return 'code'
  const source = raw.source
  if (typeof source !== 'object' || source === null || !('kind' in source)) return null
  return typeof source.kind === 'string' ? source.kind : null
}

/** An unreadable row that may be a composition: one whose kind says so, or cannot be told. */
function mayBeComposition(raw: unknown): boolean {
  const kind = rawSourceKind(raw)
  return kind !== 'code' && kind !== 'recipe'
}

function parseErrorText(
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
): string {
  return issues.map((i) => `${i.path.map(String).join('.')}: ${i.message}`).join('; ')
}

export interface CoreBlockStoreDeps {
  readonly blocks: RecordKindHandle<CoreBlockRowBody>
  readonly logger: IScopedLogger
  readonly now?: () => number
  readonly newId?: () => string
  /** The cap unit knowledge the generator stamps a recipe with; the shipped caps by default. */
  readonly units?: UnitResolver
}

export class CoreBlockStore {
  private readonly byId = new Map<string, CoreBlock>()
  /**
   * The writes of ONE block run one after another, each from the row the last one left. The runner's
   * status lands while the author saves (always so while the blocks start), and a write built on the
   * row before the other's would put the old code back, or a deleted block.
   */
  private readonly writes = new KeyedSerialiser()
  /** Rows that exist but do not parse and may be compositions — held for the composer, never dropped (D49). */
  private unreadable: readonly ComposerUnreadableBlock[] = []
  /** Every row the last load could not parse, a composition or not. */
  private skippedIds: ReadonlySet<string> = new Set()
  private readonly blocks: RecordKindHandle<CoreBlockRowBody>
  private readonly logger: IScopedLogger
  private readonly now: () => number
  private readonly newId: () => string
  private loaded = false
  private readonly units: UnitResolver
  /** Consecutive failed reads — the warn is once per run of them, not once per retry. */
  private failedLoads = 0

  constructor(deps: CoreBlockStoreDeps) {
    this.blocks = deps.blocks
    this.logger = deps.logger
    this.now = deps.now ?? ((): number => Date.now())
    this.newId = deps.newId ?? ((): string => randomUUID())
    this.units = deps.units ?? capUnitResolver(ALL_CAPABILITY_DEFINITIONS)
  }

  static of(records: Pick<RecordsAccess, 'kind'>, logger: IScopedLogger): CoreBlockStore {
    return new CoreBlockStore({
      blocks: records.kind(coreBlocksRecordKinds.blocks),
      logger,
    })
  }

  /** True only after a `load()` that READ the table. The composer withdraws nothing otherwise (D49). */
  isLoaded(): boolean {
    return this.loaded
  }

  /** Whether `list()` is every row there is: false before a load, and while a row does not parse. */
  isComplete(): boolean {
    return this.loaded && this.skippedIds.size === 0
  }

  /** Stored composition rows that do not parse, by id — the composer holds their devices. */
  unreadableCompositions(): readonly ComposerUnreadableBlock[] {
    return this.unreadable
  }

  /**
   * Hydrate every block.
   *
   * A row whose JSON no longer validates is SKIPPED with a warning rather than
   * dropped or repaired: it is somebody's code, and the honest answer to "I
   * cannot read this" is to leave it on disk and say so. A skipped row that may
   * be a COMPOSITION is also kept in `unreadableCompositions()`: absent from the
   * composer's input it would read as deleted, and its device would go (D49).
   *
   * `source` is parsed here, and a build older than D659 strips `source` and
   * rewrites the row — rolling back below D659 erases compositions.
   */
  async load(): Promise<void> {
    try {
      const page = await this.blocks.query({ limit: CORE_BLOCKS_LOAD_LIMIT })
      const rows = page.records
      if (rows.length >= CORE_BLOCKS_LOAD_LIMIT) {
        throw new Error(
          `${CORE_BLOCKS_COLLECTION} answered ${rows.length} rows, the read limit — rows past it would read as deleted`,
        )
      }
      this.byId.clear()
      this.loaded = true
      if (this.failedLoads > 0) {
        this.logger.info('core blocks loaded after failed reads', {
          meta: { failedAttempts: this.failedLoads },
        })
        this.failedLoads = 0
      }
      const skipped: string[] = []
      const unreadable: ComposerUnreadableBlock[] = []
      for (const row of rows) {
        const raw = row.data.block
        const parsed = parseStoredCoreBlock(raw)
        if (!parsed.success) {
          skipped.push(row.id)
          if (mayBeComposition(raw)) {
            const name = row.data.name
            unreadable.push({
              id: row.id,
              name: typeof name === 'string' ? name : null,
              error: parseErrorText(parsed.error.issues),
            })
          }
          continue
        }
        this.byId.set(parsed.data.id, parsed.data)
      }
      this.unreadable = unreadable
      this.skippedIds = new Set(skipped)
      await this.backfillGeneratedHashes()
      if (skipped.length > 0) {
        this.logger.warn('core blocks skipped as unreadable — left on disk, not repaired', {
          meta: { skipped: skipped.length, heldForComposer: unreadable.map((u) => u.id) },
        })
      }
    } catch (err) {
      // NOT an empty table: `isLoaded()` stays false, and the composer is told
      // so rather than handed zero blocks it would read as "all deleted" (D49).
      // The supervisor's converge retries it; one warn per run of failures.
      this.failedLoads += 1
      if (this.failedLoads === 1) {
        this.logger.warn('core block load failed — retried on every converge until it reads', {
          meta: { error: String(err) },
        })
      } else {
        this.logger.debug('core block load failed again', {
          meta: { error: String(err), failedAttempts: this.failedLoads },
        })
      }
    }
  }

  /**
   * The `generatedHash` a write stores: the fingerprint of the code when it is exactly what the
   * generator writes for the recipe it carries, absent when it is not (a hand edit clears it).
   */
  private generatedStamp(
    name: string,
    code: string,
    previous: string | undefined,
  ): { generatedHash: string | undefined } {
    const hash = generatedHashOf(name, code, this.units)
    // An unchanged code keeps its stamp even when today's generator would write other text.
    if (hash === null && previous !== undefined && previous === codeFingerprint(code)) {
      return { generatedHash: previous }
    }
    return { generatedHash: hash ?? undefined }
  }

  /**
   * Boot backfill: a recipe block saved before the stamp existed whose code IS what today's
   * generator writes gets its fingerprint. Rows that differ are left alone: they cannot be told
   * from a hand edit, and the log says which and why. `updatedAt` does not move (an open editor holds it as its version).
   */
  private async backfillGeneratedHashes(): Promise<void> {
    let stamped = 0
    for (const blockId of [...this.byId.keys()]) {
      await this.writes.run(blockId, async () => {
        const block = this.byId.get(blockId)
        if (block === undefined || block.generatedHash !== undefined) return
        if (coreBlockSourceKind(block) !== 'code') return
        const found = fingerprintAtStart(block.name, block.code, this.units)
        if (found.kind === 'left') {
          this.logger.info('core block left without a generated-code stamp', {
            meta: { blockId, reason: found.reason },
          })
        }
        if (found.kind !== 'stamp') return
        const next = { ...block, generatedHash: found.hash }
        try {
          await this.persist(next)
          this.byId.set(blockId, next)
          stamped += 1
        } catch (err) {
          this.logger.warn(
            'core block generated-code stamp not written, retried at the next load',
            { meta: { blockId, error: String(err) } },
          )
        }
      })
    }
    if (stamped > 0) {
      this.logger.info('core blocks stamped as generated', { meta: { stamped } })
    }
  }

  list(): readonly CoreBlock[] {
    return [...this.byId.values()].toSorted((a, b) => a.name.localeCompare(b.name))
  }

  get(blockId: string): CoreBlock | null {
    return this.byId.get(blockId) ?? null
  }

  async create(input: CoreBlockInput, createdBy: string): Promise<CoreBlock> {
    this.requireLoaded()
    const now = this.now()
    const normalized = normalizeCoreBlockWrite(input)
    const block: CoreBlock = CoreBlockSchema.parse({
      ...input,
      ...normalized,
      ...(input.tags === undefined ? {} : { tags: normalizeTags(input.tags) }),
      ...this.generatedStamp(input.name, normalized.code, undefined),
      id: this.newId(),
      createdBy,
      createdAt: now,
      updatedAt: now,
      // Never `running` on creation: the runner reports that, and a store that
      // claimed it would be lying about a process nobody started yet.
      status: 'stopped',
      lastChangedAt: now,
    })
    await this.persist(block)
    this.byId.set(block.id, block)
    return block
  }

  /** Apply a partial patch. Immutable: returns the NEW block. */
  update(blockId: string, patch: Partial<CoreBlockInput>): Promise<CoreBlock> {
    return this.writes.run(blockId, async () => {
      const existing = this.byId.get(blockId)
      if (!existing) throw new Error(`core block not found: ${blockId}`)
      const sourcePatch = this.normalizeSourcePatch(existing, patch)
      const nextCode = sourcePatch?.code ?? existing.code
      const nextFiles = sourcePatch !== null ? sourcePatch.files : existing.files
      const nextEntry = sourcePatch !== null ? sourcePatch.entry : existing.entry
      const codeChanged = nextCode !== existing.code
      const filesChanged =
        JSON.stringify(nextFiles ?? null) !== JSON.stringify(existing.files ?? null)
      const entryChanged = (nextEntry ?? undefined) !== (existing.entry ?? undefined)
      const fixed =
        codeChanged ||
        filesChanged ||
        entryChanged ||
        (patch.integrationId !== undefined && patch.integrationId !== existing.integrationId)
      if (fixed && coreBlockSourceKind(existing) !== 'code') {
        // Moving a composition off the hub would drop it from the composer's set
        // and withdraw its device; moving it back would mint a new id.
        throw new Error(
          `core block "${existing.name}" is a composition — its code and integration are fixed; edit it with updateComposition`,
        )
      }
      if (
        patch.name !== undefined &&
        patch.name !== existing.name &&
        coreBlockSourceKind(existing) !== 'code'
      ) {
        // A second writer of the name, without the `expectedUpdatedAt` check
        // `updateComposition` enforces. `enabled` stays here: it is the switch (D62).
        throw new Error(
          `core block "${existing.name}" is a composition — rename it with updateComposition, which checks expectedUpdatedAt`,
        )
      }
      const updated = CoreBlockSchema.parse({
        ...existing,
        ...patch,
        ...(sourcePatch !== null ? { code: nextCode, files: nextFiles, entry: nextEntry } : {}),
        ...(patch.tags === undefined ? {} : { tags: normalizeTags(patch.tags) }),
        ...(codeChanged || patch.name !== undefined
          ? this.generatedStamp(patch.name ?? existing.name, nextCode, existing.generatedHash)
          : {}),
        id: existing.id,
        createdBy: existing.createdBy,
        createdAt: existing.createdAt,
        updatedAt: Math.max(this.now(), existing.updatedAt + 1),
      })
      await this.persist(updated)
      this.byId.set(updated.id, updated)
      return updated
    })
  }

  /**
   * Replace the tags of a block. Unlike {@link update} this does NOT move
   * `updatedAt`: that stamp is the version an open composition editor holds as
   * `expectedUpdatedAt`, and a tag rename must not make its next save stale.
   */
  setTags(blockId: string, tags: readonly string[]): Promise<void> {
    return this.writes.run(blockId, async () => {
      const existing = this.byId.get(blockId)
      if (!existing) throw new Error(`core block not found: ${blockId}`)
      const { tags: _previous, ...rest } = existing
      const normalized = normalizeTags(tags)
      const next: CoreBlock = CoreBlockSchema.parse(
        normalized.length === 0 ? rest : { ...rest, tags: normalized },
      )
      await this.persist(next)
      this.byId.set(next.id, next)
    })
  }

  /** Replace the tag ids of a block (D1089); everything else is left as it is. */
  setTagIds(blockId: string, tagIds: readonly string[]): Promise<void> {
    return this.writes.run(blockId, async () => {
      const existing = this.byId.get(blockId)
      if (!existing) throw new Error(`core block not found: ${blockId}`)
      const { tagIds: _previous, ...rest } = existing
      const unique = [...new Set(tagIds)]
      const next: CoreBlock = CoreBlockSchema.parse(
        unique.length === 0 ? rest : { ...rest, tagIds: unique },
      )
      await this.persist(next)
      this.byId.set(next.id, next)
    })
  }

  /**
   * Store a composition block (D659): hub-placed, no code, never `running` on
   * creation — the composer's verdict, mirrored by the supervisor, says that.
   */
  async createComposition(input: NamedCompositionInput, createdBy: string): Promise<CoreBlock> {
    this.requireLoaded()
    const now = this.now()
    const block: CoreBlock = CoreBlockSchema.parse({
      name: input.name,
      enabled: input.enabled,
      code: '',
      source: { kind: 'composition', composition: input.composition },
      id: this.newId(),
      createdBy,
      createdAt: now,
      updatedAt: now,
      status: 'stopped',
      lastChangedAt: now,
    })
    await this.persist(block)
    this.byId.set(block.id, block)
    return block
  }

  /** Patch a composition block. Immutable: returns the NEW block. Refuses a code block by name. */
  updateComposition(blockId: string, patch: CompositionBlockPatch): Promise<CoreBlock> {
    return this.writes.run(blockId, async () => {
      const existing = this.byId.get(blockId)
      if (!existing) throw new Error(`core block not found: ${blockId}`)
      if (coreBlockSourceKind(existing) !== 'composition') {
        throw new Error(`core block "${existing.name}" is a code block — edit it with update`)
      }
      const updated = CoreBlockSchema.parse({
        ...existing,
        ...(patch.name === undefined ? {} : { name: patch.name }),
        ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
        ...(patch.composition === undefined
          ? {}
          : { source: { kind: 'composition', composition: patch.composition } }),
        // Strictly increasing: `updatedAt` is the version an update's
        // `expectedUpdatedAt` is checked against, so two saves in one
        // millisecond must not share one.
        updatedAt: Math.max(this.now(), existing.updatedAt + 1),
      })
      await this.persist(updated)
      this.byId.set(updated.id, updated)
      return updated
    })
  }

  /**
   * Record what the runner did with this block.
   *
   * Separate from {@link update} on purpose: status is the RUNNER's to write
   * and the author's to read, and letting an edit set it would let the UI claim
   * a block is running because somebody renamed it.
   */
  setStatus(blockId: string, status: CoreBlock['status'], error?: string): Promise<void> {
    return this.writes.run(blockId, async () => {
      const existing = this.byId.get(blockId)
      if (!existing) return
      const next: CoreBlock = {
        ...existing,
        status,
        lastChangedAt: this.now(),
        ...(error !== undefined ? { lastError: error } : {}),
      }
      // A block whose caller reports no error HAS no error. Keeping the previous
      // one would leave a block the operator has since fixed and stopped showing
      // the failure it recovered from — the same trap as a leftover doc comment
      // that describes the design instead of the code.
      if (error === undefined && next.lastError !== undefined) {
        delete (next as { lastError?: string }).lastError
      }
      await this.persist(next)
      this.byId.set(blockId, next)
    })
  }

  /**
   * A write before the table has been read would be wiped from memory by the
   * load that follows (it clears and refills), so it is refused by name.
   */
  private requireLoaded(): void {
    if (!this.loaded) {
      throw new Error(
        'core_blocks has not loaded yet — nothing can be created until it has; retry shortly',
      )
    }
  }

  /** Idempotent delete — an unknown id is a no-op. */
  delete(blockId: string): Promise<void> {
    return this.writes.run(blockId, async () => {
      this.byId.delete(blockId)
      this.unreadable = this.unreadable.filter((u) => u.id !== blockId)
      this.skippedIds = new Set([...this.skippedIds].filter((id) => id !== blockId))
      await this.blocks.delete(blockId)
    })
  }

  private async persist(block: CoreBlock): Promise<void> {
    const body: CoreBlockRowBody = {
      name: block.name,
      enabled: block.enabled,
      updatedAt: block.updatedAt,
      block,
    }
    const parsed = coreBlocksRecordKinds.blocks.schema.safeParse(body)
    if (!parsed.success) return
    await this.blocks.put({ id: block.id, data: parsed.data })
  }

  /**
   * Resolve a source-affecting patch into the normalized `{ code, files?, entry? }`
   * that will be stored. `null` when the patch does not touch source.
   */
  private normalizeSourcePatch(
    existing: CoreBlock,
    patch: Partial<CoreBlockInput>,
  ): { code: string; files?: Record<string, string>; entry?: string } | null {
    if (patch.files !== undefined) {
      return normalizeCoreBlockWrite({
        code: patch.code,
        files: patch.files,
        entry: patch.entry ?? existing.entry,
      })
    }
    if (patch.code === undefined && patch.entry === undefined) return null
    if (existing.files !== undefined) {
      // A single-file edit against a multi-file block updates `files[entry]`
      // and keeps the rest of the project — never silently drops siblings.
      const entry = resolveCoreBlockEntry(patch.entry ?? existing.entry)
      const files = {
        ...existing.files,
        [entry]: patch.code ?? existing.files[entry] ?? existing.code,
      }
      return normalizeCoreBlockWrite({ files, entry })
    }
    return normalizeCoreBlockWrite({
      code: patch.code ?? existing.code,
      entry: patch.entry,
    })
  }
}
