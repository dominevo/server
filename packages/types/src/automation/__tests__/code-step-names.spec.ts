// @vitest-environment node
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import type tsModule from 'typescript'
import { describe, expect, it } from 'vitest'
import { codeStepsLostByRewrite, generateAutomationBlock } from '../codegen.js'
import { readRecipeLiteral, replaceRecipeLiteral } from '../recipe-literal.js'
import type { AutomationRecipe } from '../recipe.js'
import {
  codeStepsWithLostNames,
  NAMES_CODE_STEPS_LOST,
  namesCodeStepLost,
} from '../run/code-step-names.js'

const ts: typeof tsModule = createRequire(import.meta.url)('typescript')
const MARK = "readField(7, 'switch', 'on')"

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

/** Every recipe is written: what is found here is a suspicion, and nobody is locked out by it. */
describe('a "Run code" step that seems to name a part of the engine', () => {
  const recipe: AutomationRecipe = {
    when: { kind: 'manual' },
    actions: [
      {
        kind: 'code',
        code: 'vars.seen = scope\nawait sleep(5)\nctx.logger.info(AUTOMATION_RECIPE)',
      },
      {
        kind: 'code',
        code: "const on = await readField(7, 'switch', 'on')\nctx.eventBus.emit({ category: EventCategory.DeviceStateChanged, on })",
      },
    ],
  }

  it('is found, with its place and every name', () => {
    expect(codeStepsWithLostNames(recipe.actions)).toEqual([
      { step: 2, names: ['readField', 'EventCategory'] },
    ])
  })

  it('is written all the same', () => {
    expect(generateAutomationBlock({ name: 'x', recipe })).toContain('await readField(7')
  })

  describe('and a stored block that is written again', () => {
    const today = generateAutomationBlock({ name: 'x', recipe })
    const older = `// an earlier generator\n${today}`

    it('loses the names when its text is an older one', () => {
      expect(codeStepsLostByRewrite({ name: 'x', code: older }, recipe)).toEqual([
        { step: 2, names: ['readField', 'EventCategory'] },
      ])
    })

    it('loses nothing more when its text is already today’s, whatever the order of the recipe’s keys', () => {
      expect(codeStepsLostByRewrite({ name: 'x', code: today }, recipe)).toEqual([])
      const { when, actions } = recipe
      const reordered = replaceRecipeLiteral(today, { actions, when })
      expect(reordered).not.toBe(today)
      expect(codeStepsLostByRewrite({ name: 'x', code: reordered ?? '' }, recipe)).toEqual([])
    })

    it('an instance of a template on today’s text loses nothing more', () => {
      const linked = { ...recipe, template: { templateId: 't', values: {} } }
      const code = generateAutomationBlock({ name: 'x', recipe: linked })
      expect(codeStepsLostByRewrite({ name: 'x', code }, linked)).toEqual([])
    })

    it('code whose recipe cannot be read counts as an older text', () => {
      expect(codeStepsLostByRewrite({ name: 'x', code: 'export default 1' }, recipe)).toHaveLength(
        1,
      )
    })
  })
})

/**
 * `stored-block-with-code-step.txt` is a block of the generator before D1305, word for word: what
 * its step reaches is what a step written then may name.
 */
describe('the list', () => {
  it('is every value the old block had where the step runs, and the new one has not', () => {
    const old = readFileSync(
      path.join(import.meta.dirname, 'fixtures', 'stored-block-with-code-step.txt'),
      'utf8',
    )
    const read = readRecipeLiteral(old)
    if (read.status !== 'recipe') throw new Error('no recipe in the fixture')
    const now = valuesInScope(generateAutomationBlock({ name: 'x', recipe: read.recipe }))
    const lost = [...valuesInScope(old)].filter((name) => !now.has(name))
    expect([...NAMES_CODE_STEPS_LOST].sort()).toEqual(lost.sort())
  })
})

describe('a use of a lost name', () => {
  it.each([
    ['called', 'await callCap(1)'],
    ['spread', 'f({ ...mirror })'],
    ['in a template text', 'const a = `x ${readField(`${1}`)} run`'],
    ['the value of a key', 'const a = { b: gate }'],
    ['a shorthand member', 'return { gate }'],
    ['a branch of a choice', 'const a = b ? gate : 1'],
    ['after a division', 'const a = 4 / 2; gate / 1'],
    ['after a pattern that holds quotes', 'const a = /["/`]/.test(b); gate'],
    ['the value of its own neighbour', 'const a = gate, b = 1'],
    ['inside a loop head', 'for (const a of queue) f(a)'],
    ['a call in a choice', 'const a = b ? run() : 1'],
    ['a call over several lines', 'const a = b\n  ? run()\n  : 1'],
    ['the value of a class field', 'class A { a = gate }'],
    ['after a type', "type A = 'a'\ngate.open()"],
    ['after an interface', 'interface A { a: string }\ngate.open()'],
    ['after a division of a group', 'const a = (b) / 2 / gate'],
    ['in the body of a method', 'f({ run() { return gate } })'],
  ])('%s', (_what, code) => {
    expect(namesCodeStepLost(code)).toHaveLength(1)
  })
})

describe('not a use', () => {
  it.each([
    ['a property', 'ctx.api.actions.run.mutate({}); vars?.token; a\n  .send()'],
    ['a key', "await f({ token: 1, 'x': 2, run: 3, send() { return 1 } })"],
    ['a comment', '// run the queue\n/* gate */ f()'],
    ['a text', 'f(\'run\', "gate", `token \\` ${1} send`)'],
    ['a pattern', 'f(/run|gate/g)'],
    ['a constant of its own', "const token = 'a'; f(token)"],
    ['a second constant', 'let a = f(1, 2), token = 2\nf(token)'],
    ['a destructured one', 'const { run, a: [steps], ...send } = f()\nrun(steps, send)'],
    ['a loop variable', 'for (const record of list) f(record)'],
    [
      'a function and its parameters',
      'function run(token, { gate }) { return token + gate }\nrun(1)',
    ],
    ['the parameters of an arrow', 'list.map((token) => token); list.map(async run => run)'],
    ['a typed arrow', 'const f = (token: string): number => token.length'],
    ['a caught error', 'try { f() } catch (record) { g(record) }'],
    ['the methods of a type', 'const a: { run(): void; f: A<B>\n token: A } = f()'],
    ['a type', 'const a: { run: string; token?: number } = f()'],
    [
      'the methods of an object',
      'f({ async run() { return 1 }, *send() {}, async *steps() {}, get token() { return 1 } })',
    ],
    [
      'the members of a class',
      `class A {
        token = 1
        static queue: string[] = []
        private readonly gate?: number
        static run() { return this.token }
        get site(): string { return 'a' }
        record
        send(steps: number): void { f(steps) }
      }`,
    ],
    [
      'the members of an interface',
      'interface A { run(): void\n token: string; send(steps: A): A }',
    ],
    ['a type of its own', "type site = 'a' | 'b'\nconst a: site = 'a'"],
    ['a type over several lines', 'type site =\n  | { run: 1 }\n  | { token: 2 }\nf()'],
    ['an enum of its own', 'enum site { run, token = 2 }\nf(site.run)'],
    ['a label', 'queue: for (const a of b) { if (a) break queue }'],
    ['a label after a statement', 'f()\nqueue: for (const a of b) continue queue'],
    ['a pattern after a condition', 'if (a) /run|gate/.test(b)'],
    ['a pattern after a block', 'if (a) { f() }\n/run/.exec(b)'],
    [
      'an arrow that returns a promise',
      'const f = async (token: string): Promise<void> => g(token)',
    ],
    [
      'an arrow with types that hold more types',
      'const f = (token: Map<string, number>, run: () => void): Map<string, { a: number }> => g(token, run)',
    ],
    ['an arrow that returns an object type', 'const f = (token: A): { ok: boolean } => g(token)'],
    ['a type guard', 'const f = (token: unknown): token is string => true'],
    ['the parameters of a declared function', 'declare function f(token: string): void\nf(1)'],
  ])('%s', (_what, code) => {
    expect(namesCodeStepLost(code)).toEqual([])
  })
})
