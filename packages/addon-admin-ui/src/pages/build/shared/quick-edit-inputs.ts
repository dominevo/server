/**
 * What each Build section writes when Quick edit changes only the name and the
 * tags. Every builder starts from the stored item and replaces those two fields,
 * so the save carries everything else untouched — a rename never drops a step,
 * a point or a file.
 */
import {
  type ActionEntry,
  type CoreBlock,
  type CoreBlockInput,
  codeStepsWithLostNames,
  generateAutomationBlock,
  type Scheduler,
  type SchedulerInput,
  type TemplateRecord,
} from '@dominevo/types'
import { parseRecipeFromCode } from '../automation/recipe-from-code'
import { type DraftCheck, checkDraft, draftOf } from '../actions/action-draft'
import { schedulerInputOf } from '../schedulers/scheduler-model'
import type { TemplateDraft } from '../../../components/remote/TemplateEditorDialog'
import type { QuickEditValues } from './QuickEditDialog'

/** A script, or any core block whose source is kept as it is. */
export function blockQuickEditInput(block: CoreBlock, next: QuickEditValues): CoreBlockInput {
  return {
    name: next.name,
    code: block.code,
    ...(block.files === undefined ? {} : { files: block.files }),
    ...(block.entry === undefined ? {} : { entry: block.entry }),
    enabled: block.enabled,
    ...(block.integrationId === undefined ? {} : { integrationId: block.integrationId }),
    ...(block.settingsSchema === undefined ? {} : { settingsSchema: block.settingsSchema }),
    tags: [...next.tags],
  }
}

/** Why a rename left the stored code as it was. */
export type KeptCode =
  | { readonly kind: 'lost-names'; readonly step: number; readonly names: readonly string[] }
  | { readonly kind: 'reason'; readonly reason: string }

export interface AutomationQuickEdit {
  readonly input: CoreBlockInput
  /** Set when a rename could not write the code again; the person is told. */
  readonly keptCode: KeptCode | null
}

/**
 * An automation: the generated source names the automation, so a rename
 * regenerates it from the recipe it embeds. The stored source is kept, and the
 * reason returned, when the recipe cannot be read or generated, and when an
 * older text has a step that may stop working once it is written again.
 */
export function automationQuickEditInput(
  block: CoreBlock,
  next: QuickEditValues,
): AutomationQuickEdit {
  const input = blockQuickEditInput(block, next)
  if (next.name === block.name) return { input, keptCode: null }
  const parsed = parseRecipeFromCode(block.code)
  if (!parsed.ok) return { input, keptCode: { kind: 'reason', reason: parsed.reason } }
  const { recipe } = parsed
  try {
    const [lost] = codeStepsWithLostNames(recipe.actions)
    // Text that is already today's has nothing left to lose.
    if (
      lost !== undefined &&
      generateAutomationBlock({ name: block.name, recipe }) !== block.code
    ) {
      return { input, keptCode: { kind: 'lost-names', ...lost } }
    }
    return {
      input: { ...input, code: generateAutomationBlock({ name: next.name, recipe }) },
      keptCode: null,
    }
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : String(error)
    return { input, keptCode: { kind: 'reason', reason } }
  }
}

export function actionQuickEditInput(entry: ActionEntry, next: QuickEditValues): DraftCheck {
  return checkDraft({ ...draftOf(entry), name: next.name, tags: next.tags })
}

export function schedulerQuickEditInput(entry: Scheduler, next: QuickEditValues): SchedulerInput {
  return { ...schedulerInputOf(entry), name: next.name, tags: [...next.tags] }
}

export function templateQuickEditDraft(row: TemplateRecord, next: QuickEditValues): TemplateDraft {
  return { id: row.id, kind: row.kind, name: next.name, payload: row.payload, tags: next.tags }
}

/** The values the modal opens with. */
export function quickEditValuesOf(item: {
  readonly name: string
  readonly tags?: readonly string[]
}): QuickEditValues {
  return { name: item.name, tags: item.tags ?? [] }
}
