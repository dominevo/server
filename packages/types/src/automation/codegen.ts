/**
 * Recipe → the TypeScript of a core block. A visual automation compiles to a block; the block says
 * WHAT the automation is and calls the one implementation of how one behaves, `runAutomation`
 * (`automation/run/`, D1305). The text holds three things: the recipe, one function per "Run code"
 * step, and that call.
 *
 * So a change of behaviour goes to `automation/run/`, never here, and this text should not change
 * again: a new text reaches a stored automation only when it is saved.
 *
 * The recipe travels INSIDE the text as `AUTOMATION_RECIPE`, a JSON literal: it is what the editor
 * opens the automation from, and what tells a generated block from one edited by hand.
 *
 * Nothing here evaluates anything. The text is compiled by esbuild inside the block pipeline like
 * hand-written code: no `eval`, no `new Function`, no `vm` (`scripts/check-no-dynamic-eval.ts`).
 */

import { type AutomationAction, type AutomationRecipe, validateRecipeBounds } from './recipe.js'
import { instanceCodeHash, readRecipeLiteral } from './recipe-literal.js'
import { type CodeStepWithLostNames, codeStepsWithLostNames } from './run/code-step-names.js'

export interface GenerateAutomationBlockInput {
  /** The block's name — the ONE name for the artefact (§2.1). */
  readonly name: string
  readonly recipe: AutomationRecipe
}

/** A "Run code" step and where it sits in the recipe. */
interface CodeStepSite {
  readonly path: string
  readonly code: string
}

/** The code steps of the recipe: the schema allows them only in the automation's own list. */
function codeStepsOf(actions: readonly AutomationAction[]): readonly CodeStepSite[] {
  return actions.flatMap((action, at) =>
    action.kind === 'code' ? [{ path: `actions.${at}`, code: action.code }] : [],
  )
}

/** The step's text is the body of a function of its own, so what it declares cannot clash with what it is given. */
function emitCodeStep({ path, code }: CodeStepSite): string {
  const body = code
    .split('\n')
    .map((line) => `        ${line}`)
    .join('\n')
  return `    ${JSON.stringify(path)}: ({ vars, scope, env, sleep }) =>
      (async () => {
${body}
      })(),`
}

/**
 * Compile a recipe to the TypeScript of a core block.
 *
 * Throws when the recipe is out of bounds — generation is not the place to
 * discover that, but it is the last place it can still be caught before code
 * that the operator did not author starts running. A "Run code" step that seems to
 * name what it cannot reach is written all the same: who saves is warned, and who
 * rewrites unattended asks {@link codeStepsLostByRewrite} first.
 *
 * An instance of an automation template (#527) also carries the fingerprint of
 * the code it was generated as (`template.codeHash`), so the hub can tell a
 * block edited by hand from one it may regenerate. The fingerprint blanks the
 * literal, so stamping it does not change it.
 */
export function generateAutomationBlock(input: GenerateAutomationBlockInput): string {
  const link = input.recipe.template
  if (link === undefined) return renderAutomationBlock(input)
  const unstamped = {
    templateId: link.templateId,
    values: link.values,
    ...(link.problems === undefined ? {} : { problems: link.problems }),
  }
  const first = renderAutomationBlock({
    ...input,
    recipe: { ...input.recipe, template: unstamped },
  })
  const codeHash = instanceCodeHash(first)
  if (codeHash === null) return first
  return renderAutomationBlock({
    ...input,
    recipe: { ...input.recipe, template: { ...unstamped, codeHash } },
  })
}

/** A block as it is stored: its name and its code. */
export interface StoredAutomationCode {
  readonly name: string
  readonly code: string
}

/** Whether the block's text, its recipe aside, is what this generator writes for that recipe. */
function isTodaysText({ name, code }: StoredAutomationCode): boolean {
  const read = readRecipeLiteral(code)
  if (read.status !== 'recipe' || validateRecipeBounds(read.recipe) !== null) return false
  return (
    instanceCodeHash(generateAutomationBlock({ name, recipe: read.recipe })) ===
    instanceCodeHash(code)
  )
}

/**
 * The "Run code" steps that may stop working when `stored` is written again as `next`, with nobody
 * there to be warned. None when the stored text is already today's: such a step lost the names when
 * it was saved, and holding the block back would only keep it from following its devices.
 */
export function codeStepsLostByRewrite(
  stored: StoredAutomationCode,
  next: AutomationRecipe,
): readonly CodeStepWithLostNames[] {
  const lost = codeStepsWithLostNames(next.actions)
  return lost.length === 0 || isTodaysText(stored) ? [] : lost
}

function renderAutomationBlock({ name, recipe }: GenerateAutomationBlockInput): string {
  const boundsError = validateRecipeBounds(recipe)
  if (boundsError !== null) {
    throw new Error(`cannot generate an automation from an invalid recipe: ${boundsError}`)
  }
  const codeSteps = codeStepsOf(recipe.actions)
  const declared =
    codeSteps.length === 0
      ? ''
      : `  // the "Run code" steps, by where they sit in the recipe
  const codeSteps: AutomationCodeSteps = {
${codeSteps.map(emitCodeStep).join('\n')}
  }
`
  return `import type { AddonContext${codeSteps.length === 0 ? '' : ', AutomationCodeSteps'} } from '@dominevo/types'
import { automationHostOf, runAutomation } from '@dominevo/types'

/**
 * ${name}
 *
 * GENERATED FROM A RECIPE — do not edit by hand. Editing this file makes it a
 * script: the visual editor reads AUTOMATION_RECIPE below, and hand edits are
 * lost the next time the recipe is saved. Use "Eject to code" to take ownership
 * of it permanently (one way).
 */

const AUTOMATION_RECIPE = ${JSON.stringify(recipe, null, 2)} as const

export default function block(ctx: AddonContext) {
${declared}  return runAutomation(automationHostOf(ctx), AUTOMATION_RECIPE${codeSteps.length === 0 ? '' : ', codeSteps'})
}
`
}
