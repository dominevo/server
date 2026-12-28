// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { generateAutomationBlock } from '../codegen.js'
import { namesCodeStepLost } from '../run/code-step-names.js'

const save = (...codes: readonly string[]): string =>
  generateAutomationBlock({
    name: 'x',
    recipe: { when: { kind: 'manual' }, actions: codes.map((code) => ({ kind: 'code', code })) },
  })

describe('a "Run code" step that names a part of the engine', () => {
  it('is refused when it is saved, with the step and every name', () => {
    expect(() =>
      save(
        'vars.seen = 1',
        "const on = await readField(7, 'switch', 'on')\nctx.eventBus.emit({ category: EventCategory.DeviceStateChanged, on })",
      ),
    ).toThrow(/^step 2 \("Run code"\) uses "readField", "EventCategory",/)
  })

  it('is saved when it uses only what it is given', () => {
    expect(() =>
      save("vars.seen = scope\nawait sleep(5)\nctx.logger.info('x', { meta: AUTOMATION_RECIPE })"),
    ).not.toThrow()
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
    ['a type', 'const a: { run: string; token?: number } = f()'],
  ])('%s', (_what, code) => {
    expect(namesCodeStepLost(code)).toEqual([])
  })
})
