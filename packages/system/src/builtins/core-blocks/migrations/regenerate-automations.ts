/**
 * Regenerate stored generated automations after the generator changed.
 *
 * A generated automation is code stored with the recipe it came from
 * (`AUTOMATION_RECIPE`); a change to the generator reaches a stored one only
 * when it is regenerated, exactly as saving it in the editor would.
 *
 * Only code that is still what a generator wrote is regenerated: its body (the
 * recipe literal blanked, as `instanceCodeHash` reads it) must equal one of the
 * bodies the migration names as written by an earlier generator for that same
 * recipe. Code edited by hand, or written by a generator the migration does
 * not know, is left exactly as it is and logged per automation: regenerating
 * it would lose what it does differently. A hand-written script (no recipe) is
 * not an automation here. A rerun finds every regenerated automation already
 * current and edits nothing.
 */
import {
  type CoreBlock,
  CoreBlockSchema,
  generateAutomationBlock,
  instanceCodeHash,
  type MigrationProcedureResult,
  readRecipeLiteral,
  resolveCoreBlockEntry,
} from '@dominevo/types'
import type { CoreBlockRowBody } from '../record-kinds.js'
import { parseStoredCoreBlock } from '../stored-block.js'
import type { CoreBlocksMigrationPorts, StoredBlockRow } from './pump-cycle-split.js'

/** One generator change, as a list of text replacements: [before, after]. */
export type GeneratorEdits = readonly (readonly [string, string])[]

/** The code the generator wrote for the same recipe before `edits`. */
export function withoutGeneratorEdits(current: string, edits: GeneratorEdits): string {
  return edits.reduce((code, [before, after]) => code.split(after).join(before), current)
}

export interface AutomationRegeneration {
  /** The bodies an earlier generator wrote for the recipe `fresh` was generated from. */
  readonly earlier: (fresh: string) => readonly string[]
  /** Warn line for an automation left as it was. */
  readonly leftMessage: string
  /** Info line for an automation regenerated. */
  readonly doneMessage: string
}

/** What happened to one stored automation. */
type Verdict =
  | { readonly kind: 'skip' }
  | { readonly kind: 'regenerate'; readonly code: string }
  | { readonly kind: 'leave'; readonly reason: string }

function verdictOf(block: CoreBlock, regeneration: AutomationRegeneration): Verdict {
  const read = readRecipeLiteral(block.code)
  if (read.status === 'none') return { kind: 'skip' }
  if (read.status === 'invalid')
    return { kind: 'leave', reason: `its recipe does not read: ${read.detail}` }
  const fresh = generateAutomationBlock({ name: block.name, recipe: read.recipe })
  const stored = instanceCodeHash(block.code)
  if (stored === instanceCodeHash(fresh)) return { kind: 'skip' }
  const known = regeneration.earlier(fresh).some((body) => stored === instanceCodeHash(body))
  if (!known) {
    return {
      kind: 'leave',
      reason:
        'the code is not what its recipe generates (edited by hand, or written by an older version); saving it in the editor moves it',
    }
  }
  return { kind: 'regenerate', code: fresh }
}

/** The block with its code (and, multi-file, its entry file) replaced. */
function withCode(block: CoreBlock, code: string, updatedAt: number): CoreBlock {
  if (block.files === undefined) return { ...block, code, updatedAt }
  const entry = resolveCoreBlockEntry(block.entry)
  return { ...block, code, files: { ...block.files, [entry]: code }, updatedAt }
}

interface Rewrite {
  readonly row: StoredBlockRow
  readonly data: CoreBlockRowBody
}

function rewriteOf(
  row: StoredBlockRow,
  ports: CoreBlocksMigrationPorts,
  regeneration: AutomationRegeneration,
): Rewrite | null {
  const parsed = parseStoredCoreBlock(row.data.block)
  if (!parsed.success) return null
  const block = parsed.data
  const verdict = verdictOf(block, regeneration)
  if (verdict.kind === 'skip') return null
  if (verdict.kind === 'leave') {
    ports.warn(regeneration.leftMessage, {
      blockId: row.id,
      name: block.name,
      reason: verdict.reason,
    })
    return null
  }
  const updatedAt = Math.max(block.updatedAt + 1, ports.now())
  const next = CoreBlockSchema.safeParse(withCode(block, verdict.code, updatedAt))
  if (!next.success) {
    ports.warn('automation left as it was: the regenerated block does not validate', {
      blockId: row.id,
      name: block.name,
      reason: next.error.message,
    })
    return null
  }
  return { row, data: { ...row.data, updatedAt, block: next.data } }
}

export async function regenerateStoredAutomations(
  ports: CoreBlocksMigrationPorts,
  regeneration: AutomationRegeneration,
): Promise<MigrationProcedureResult> {
  const rows = await ports.listBlockRows()
  const rewrites = rows.flatMap((row) => {
    const rewrite = rewriteOf(row, ports, regeneration)
    return rewrite === null ? [] : [rewrite]
  })
  if (rewrites.length === 0) return { outcome: 'already-done', summary: { automations: 0 } }
  let regenerated = 0
  for (const { row, data } of rewrites) {
    try {
      await ports.replaceBlockRow(row.id, data, row.rev)
    } catch (error: unknown) {
      ports.warn('automation left as it was: the regenerated code could not be saved', {
        blockId: row.id,
        name: data.name,
        reason: error instanceof Error ? error.message : String(error),
      })
      continue
    }
    regenerated += 1
    ports.info(regeneration.doneMessage, { blockId: row.id, name: data.name })
  }
  return { outcome: 'done', summary: { automations: regenerated } }
}
