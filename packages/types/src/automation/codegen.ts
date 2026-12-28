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
import { instanceCodeHash } from './recipe-literal.js'
import { namesCodeStepLost } from './run/code-step-names.js'

export interface GenerateAutomationBlockInput {
  /** The block's name — the ONE name for the artefact (§2.1). */
  readonly name: string
  readonly recipe: AutomationRecipe
}

/** A "Run code" step and where it sits in the recipe. */
interface CodeStepSite {
  readonly path: string
  /** Its place in the list, from 1, as the editor numbers it. */
  readonly place: number
  readonly code: string
}

/** The code steps of the recipe: the schema allows them only in the automation's own list. */
function codeStepsOf(actions: readonly AutomationAction[]): readonly CodeStepSite[] {
  return actions.flatMap((action, at) =>
    action.kind === 'code' ? [{ path: `actions.${at}`, place: at + 1, code: action.code }] : [],
  )
}

/** Why a code step cannot run in a block, or `null`: it names a part of the engine it was once pasted beside. */
function lostNamesProblem(steps: readonly CodeStepSite[]): string | null {
  for (const { place, code } of steps) {
    const names = namesCodeStepLost(code)
    if (names.length === 0) continue
    return `step ${place} ("Run code") uses ${names.map((name) => `"${name}"`).join(', ')}, which a step can no longer reach: use what \`ctx\` and \`vars\` offer, or declare it in the step`
  }
  return null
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
 * that the operator did not author starts running. It throws, too, when a "Run
 * code" step names something it can no longer reach (`run/code-step-names.ts`).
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

function renderAutomationBlock({ name, recipe }: GenerateAutomationBlockInput): string {
  const boundsError = validateRecipeBounds(recipe)
  if (boundsError !== null) {
    throw new Error(`cannot generate an automation from an invalid recipe: ${boundsError}`)
  }
  const codeSteps = codeStepsOf(recipe.actions)
  const lostNames = lostNamesProblem(codeSteps)
  if (lostNames !== null) throw new Error(lostNames)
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
