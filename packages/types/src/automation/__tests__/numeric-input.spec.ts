import { describe, expect, it } from 'vitest'
import {
  ActionEntrySchema,
  ActionRunModeSchema,
  IDLE_ACTION_STATUS,
  numericBindingIssues,
  resolveActionRunMode,
} from '../action.js'
import { NumericInputError, resolveNumericInput } from '../numeric-input.js'
import {
  AutomationActionSchema,
  type AutomationRecipe,
  NarrowActionStepSchema,
  numericBindingsOf,
  validateRecipeBounds,
  waitSecondsOf,
} from '../recipe.js'
import { RunGate } from '../run-gate.js'

const IF = {
  kind: 'device-is',
  deviceId: 1,
  cap: 'switch',
  fieldPath: 'on',
  operator: 'eq',
  value: true,
} as const
const RULE = { label: 'wait', min: 0, max: 60, integer: false } as const
const bag: Record<string, unknown> = { minuti: 5, text: '5', big: 99, half: 1.5, nan: Number.NaN }

describe('resolveNumericInput', () => {
  it('passes a literal through and reads a bound variable', () => {
    expect(resolveNumericInput(3, RULE, (n) => bag[n])).toBe(3)
    expect(resolveNumericInput({ $var: 'minuti' }, RULE, (n) => bag[n])).toBe(5)
  })

  it.each([
    ['missing', 'gone', /has no value/],
    ['text', 'text', /not a finite number/],
    ['NaN', 'nan', /not a finite number/],
    ['over the bound', 'big', /outside 0 to 60/],
  ])('refuses a variable that is %s, naming the field and the variable', (_n, name, message) => {
    expect(() => resolveNumericInput({ $var: name }, RULE, (n) => bag[n])).toThrow(
      NumericInputError,
    )
    expect(() => resolveNumericInput({ $var: name }, RULE, (n) => bag[n])).toThrow(message)
    expect(() => resolveNumericInput({ $var: name }, RULE, (n) => bag[n])).toThrow(/wait.*"/)
  })

  it('holds an integer field to a whole number', () => {
    expect(() =>
      resolveNumericInput({ $var: 'half' }, { ...RULE, integer: true }, (n) => bag[n]),
    ).toThrow(/whole number/)
  })
})

describe('the step schemas accept a binding where a number goes', () => {
  it('a wait takes a unit and a variable; its literal ceiling is judged after the unit', () => {
    const wait = (seconds: unknown, unit?: string) =>
      AutomationActionSchema.safeParse({ kind: 'wait', seconds, ...(unit ? { unit } : {}) })
    expect(wait({ $var: 'minuti' }, 'minutes').success).toBe(true)
    expect(wait(60, 'minutes').success).toBe(true)
    expect(wait(61, 'minutes').success).toBe(false)
    expect(wait(3601).success).toBe(false)
    expect(wait(2, 'hours').success).toBe(false)
    expect(wait(1, 'days').success).toBe(false)
    expect(waitSecondsOf({ seconds: 2, unit: 'minutes' })).toBe(120)
    expect(waitSecondsOf({ seconds: { $var: 'x' } })).toBeNull()
  })

  it('every plain numeric field takes the binding: repeat, probe, http, wait-until', () => {
    const bound = { $var: 'n' }
    const steps = [
      { kind: 'wait-until', when: IF, timeoutS: bound, onTimeout: 'continue' },
      { kind: 'probe', host: 'h', port: bound, timeoutSeconds: bound, retryUntilSeconds: bound },
      {
        kind: 'http-request',
        method: 'GET',
        url: 'http://x',
        timeoutSeconds: bound,
        retryUntilSeconds: bound,
      },
      {
        kind: 'repeat',
        loop: { by: 'count', count: bound },
        steps: [{ kind: 'wait', seconds: bound }],
      },
    ]
    const found = steps.flatMap((s) => {
      const parsed = AutomationActionSchema.safeParse(s)
      return parsed.success
        ? numericBindingsOf(parsed.data).map((b) => b.path)
        : [`REFUSED ${s.kind}`]
    })
    expect(found).not.toContain(expect.stringContaining('REFUSED'))
    expect(found).toEqual(
      expect.arrayContaining([
        'timeoutS',
        'port',
        'timeoutSeconds',
        'retryUntilSeconds',
        'loop.count',
        'repeat › step 1 seconds',
      ]),
    )
  })

  it('a list that has no variables refuses a bound wait; an automation is refused at save', () => {
    expect(NarrowActionStepSchema.safeParse({ kind: 'wait', seconds: { $var: 'm' } }).success).toBe(
      false,
    )
    const recipe: AutomationRecipe = {
      when: IF,
      actions: [{ kind: 'wait', seconds: { $var: 'm' } }],
    }
    expect(validateRecipeBounds(recipe)).toMatch(/needs an action/)
  })

  it('an automation may take the time of "Turn off" from its run, as its arguments do (D1315)', () => {
    const turnOn: AutomationRecipe['actions'][number] = {
      kind: 'command',
      target: { kind: 'devices', ids: [4] },
      actionId: 'switch.on',
      onFor: { seconds: { $var: 'score' }, unit: 'minutes' },
    }
    expect(validateRecipeBounds({ when: IF, actions: [turnOn] })).toBeNull()
    expect(
      validateRecipeBounds({
        when: IF,
        actions: [turnOn, { kind: 'wait', seconds: { $var: 'm' } }],
      }),
    ).toMatch(/step 2: .*needs an action/)
  })
})

describe('an action entry', () => {
  const entry = (steps: unknown, variables?: unknown) =>
    ActionEntrySchema.safeParse({
      id: 'internal:abc',
      name: 'x',
      addonId: 'core-blocks',
      source: 'internal',
      readOnly: false,
      status: IDLE_ACTION_STATUS,
      steps,
      ...(variables === undefined ? {} : { variables }),
    })

  it('binds only to a declared number variable', () => {
    const wait = [{ kind: 'wait', seconds: { $var: 'm' } }]
    expect(entry(wait, [{ name: 'm', type: 'number' }]).success).toBe(true)
    expect(entry(wait).success).toBe(false)
    expect(entry(wait, [{ name: 'm', type: 'string' }]).success).toBe(false)
  })
})

describe('the action run mode', () => {
  it("is the automations' vocabulary minus cooldown, and absent means restart", () => {
    expect(ActionRunModeSchema.safeParse({ mode: 'parallel', max: 2 }).success).toBe(true)
    expect(ActionRunModeSchema.safeParse({ mode: 'cooldown', minutes: 5 }).success).toBe(false)
    expect(resolveActionRunMode({})).toEqual({ mode: 'restart' })
    expect(resolveActionRunMode({ runMode: { mode: 'single' } })).toEqual({
      mode: 'single',
    })
  })

  it('the gate can drop the starts that were waiting', () => {
    const gate = new RunGate({ mode: 'queued', max: 2 })
    gate.admit()
    gate.admit()
    expect(gate.queuedTriggers).toBe(1)
    expect(gate.cancelQueued()).toBe(1)
    expect(gate.queuedTriggers).toBe(0)
  })
})

describe('review fixes', () => {
  it('a bound number names the block it sits in', () => {
    expect(
      numericBindingIssues(
        [
          { kind: 'wait', seconds: 1 },
          {
            kind: 'repeat',
            loop: { by: 'count', count: 2 },
            steps: [{ kind: 'wait', seconds: { $var: 'ghost' } }],
          },
        ],
        [],
      ),
    ).toEqual(['step 2 › repeat › step 1 seconds: "ghost" is not a variable of this action'])
  })
})
