// @vitest-environment node
/**
 * The names a "Run code" step could use in a block of the previous generator and cannot use now,
 * read from the previous text itself: a step that names one is refused when it is saved. It goes
 * with the previous text.
 */
import { createRequire } from 'node:module'
import type tsModule from 'typescript'
import { expect, it } from 'vitest'
import { generateAutomationBlock } from '../../codegen.js'
import type { AutomationRecipe } from '../../recipe.js'
import { NAMES_CODE_STEPS_LOST } from '../../run/code-step-names.js'
import { COVERAGE_RECIPES } from './coverage-recipes.js'
import { generateAutomationBlock as generatePreviousBlock } from './previous-codegen.js'

const ts: typeof tsModule = createRequire(import.meta.url)('typescript')
const MARK = 'WHERE_THE_STEP_RUNS()'

/** Every value in scope where a code step's text sits; what only a type names is gone at run time. */
function valuesInScope(source: string): ReadonlySet<string> {
  const file = ts.createSourceFile('block.ts', source, ts.ScriptTarget.Latest, true)
  const names = new Set<string>()
  const bind = (name: tsModule.BindingName): void => {
    if (ts.isIdentifier(name)) names.add(name.text)
    else for (const e of name.elements) if (ts.isBindingElement(e)) bind(e.name)
  }
  const declare = (s: tsModule.Statement): void => {
    if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) bind(d.name)
    if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) names.add(s.name.text)
    if (!ts.isImportDeclaration(s) || s.importClause?.isTypeOnly === true) return
    const imported = s.importClause?.namedBindings
    if (imported === undefined || !ts.isNamedImports(imported)) return
    for (const e of imported.elements) if (!e.isTypeOnly) names.add(e.name.text)
  }
  const markIn = (node: tsModule.Node): tsModule.Node | undefined =>
    ts.isCallExpression(node) && node.getText() === MARK
      ? node
      : ts.forEachChild(node, (child) => markIn(child))
  const mark = markIn(file)
  if (mark === undefined) throw new Error('the step is not in the text')
  for (let node: tsModule.Node | undefined = mark; node !== undefined; node = node.parent) {
    if (ts.isSourceFile(node) || ts.isBlock(node)) node.statements.forEach(declare)
    if (ts.isFunctionLike(node)) for (const p of node.parameters) bind(p.name)
  }
  return names
}

const withStep = (recipe: AutomationRecipe): AutomationRecipe => ({
  ...recipe,
  actions: [...recipe.actions, { kind: 'code', code: MARK }],
})

it('are exactly the names the save refuses', () => {
  const lost = new Set<string>()
  for (const recipe of COVERAGE_RECIPES.map(withStep)) {
    const now = valuesInScope(generateAutomationBlock({ name: 'x', recipe }))
    for (const name of valuesInScope(generatePreviousBlock({ name: 'x', recipe }))) {
      if (!now.has(name)) lost.add(name)
    }
  }
  expect([...NAMES_CODE_STEPS_LOST].sort()).toEqual([...lost].sort())
})
