/**
 * Entity drafting: the pure core of "describe it, get a draft" (#375 phase 1).
 * No model call lives here — a caller supplies the model and the site.
 */
export * from './draft-types.js'
export { compareDraft } from './compare-draft.js'
export { COMPOSITION_TARGET_CAP_NAMES, compositionTargetCaps } from './composition-caps.js'
export {
  buildDraftPrompt,
  buildRepairPrompt,
  type DraftPrompt,
  FEW_SHOT_COUNT,
  GRAMMAR_MAX_LINES,
  grammarFor,
  selectFewShots,
} from './draft-prompt.js'
export { buildDraftJsonSchema, WHEN_UNROLL_DEPTH } from './draft-schemas.js'
export { validateDraft } from './validate-draft.js'
export { buildVocabularySlice, type SliceOptions, sliceCapOf } from './vocabulary-slice.js'
export * from './staged/stage-runner.js'
export * from './staged/slot-kit.js'
export * from './staged/automation-state.js'
export * from './staged/ai-availability.js'
export * from './staged/ai-actions-provider.js'
export * from './staged/ai-actions-wiring.js'
export * from './staged/ai-action-definitions.js'
export * from './staged/draft-site-reader.js'
export * from './staged/draft-api-ports.js'
export {
  automationPlan,
  runAutomationDraft,
  type RunAutomationDraftInput,
} from './staged/automation-stages.js'
export {
  NC_DRAFT_DELIVERIES,
  ncRulePlan,
  runNcRuleDraft,
  validateNcRuleDraft,
  type NcRuleSite,
  type NcTargetChoice,
  type RunNcRuleDraftInput,
} from './staged/nc-rule-stages.js'
