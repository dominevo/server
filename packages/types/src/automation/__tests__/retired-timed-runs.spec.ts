import { describe, expect, it } from 'vitest'
import { AutomationTemplatePayloadSchema } from '../../template/automation-template.js'
import {
  LinkedTriggerActionParamsSchema,
  linkedTriggerActionParamsOf,
} from '../../template/linked-trigger.js'
import { ActionStepSchema, AutomationRecipeSchema, NarrowActionStepSchema } from '../recipe.js'
import {
  convertFountainRuns,
  convertRetiredRuns,
  namesRetiredRun,
  RETIRED_RUN_REFUSAL,
} from '../retired-timed-runs.js'
import { TemplateInputValuesSchema } from '../template-link.js'

const target = { kind: 'devices', ids: [7] }
const minutes = (duration: unknown, rest: object = {}) => ({
  kind: 'command',
  target,
  actionId: 'timedRun.runForMinutes',
  args: { duration },
  ...rest,
})
const when = { kind: 'device-event', category: 'motion.on-motion-changed' }

describe('convertRetiredRuns', () => {
  it('a step becomes "Turn on", off after the same time, and every other field survives', () => {
    const guard = {
      kind: 'device-is',
      deviceId: 3,
      cap: 'switch',
      fieldPath: 'on',
      operator: 'eq',
      value: true,
    }
    const stored = {
      when,
      actions: [
        minutes(5, { if: guard, continueOnError: true, enabled: false, mark: 'kept' }),
        {
          kind: 'command',
          target: { kind: 'domain', deviceType: 'light', areaId: 'hall' },
          actionId: 'timedRun.runForSeconds',
          args: { duration: 45 },
          argUnits: { duration: 's' },
        },
      ],
      mark: 'kept',
    }
    const { value, converted, left } = convertRetiredRuns(stored)
    expect({ converted, left }).toEqual({ converted: 2, left: 0 })
    expect(value).toEqual({
      when,
      actions: [
        {
          kind: 'command',
          target,
          actionId: 'switch.on',
          if: guard,
          continueOnError: true,
          enabled: false,
          mark: 'kept',
          onFor: { seconds: 300 },
        },
        {
          kind: 'command',
          target: { kind: 'domain', deviceType: 'light', areaId: 'hall' },
          actionId: 'switch.on',
          onFor: { seconds: 45 },
        },
      ],
      mark: 'kept',
    })
    expect(AutomationRecipeSchema.safeParse(value).success).toBe(true)
  })

  it('a second pass changes nothing, and hands back the very same value', () => {
    const once = convertRetiredRuns({ when, actions: [minutes(5)] }).value
    const twice = convertRetiredRuns(once)
    expect(twice).toEqual({ value: once, converted: 0, left: 0 })
    expect(twice.value).toBe(once)
  })

  it('reaches a step inside a block, a branch and an else', () => {
    const stored = [
      { kind: 'parallel', steps: [minutes(1), minutes(2)] },
      { kind: 'choose', branches: [{ if: when, steps: [minutes(3)] }], else: [minutes(4)] },
      { kind: 'wait', seconds: 1, if: when, else: [minutes(5)] },
    ]
    const { value, converted } = convertRetiredRuns(stored)
    expect(converted).toBe(5)
    expect(namesRetiredRun(JSON.stringify(value))).toBe(false)
  })

  it('a link: the time moves to its own input, its origins and its condition survive', () => {
    const sources = [
      { kind: 'device-becomes', deviceId: 3, cap: 'motion', fieldPath: 'detected', becomes: true },
    ]
    const link = {
      templateId: 'builtin:linked-trigger',
      values: {
        target: 7,
        action: { actionId: 'timedRun.runForMinutes', args: { duration: 2 } },
        when: sources,
        mark: 'kept',
      },
      codeHash: 'abc',
    }
    const { value, converted } = convertRetiredRuns({ template: link })
    expect(converted).toBe(1)
    expect(value).toEqual({
      template: {
        ...link,
        values: {
          target: 7,
          action: { actionId: 'switch.on' },
          when: sources,
          mark: 'kept',
          onFor: 120,
        },
      },
    })
    const { mark: _mark, ...values } = {
      target: 7,
      action: { actionId: 'switch.on' },
      when: sources,
      mark: 'kept',
      onFor: 120,
    }
    expect(linkedTriggerActionParamsOf(TemplateInputValuesSchema.parse(values))).toMatchObject({
      onForSeconds: 120,
    })
  })

  it('a variable keeps its unit; part of a minute is rounded to a whole second', () => {
    expect(convertRetiredRuns(minutes({ $var: 'how_long' })).value).toMatchObject({
      onFor: { seconds: { $var: 'how_long' }, unit: 'minutes' },
    })
    expect(convertRetiredRuns(minutes(0.51)).value).toMatchObject({ onFor: { seconds: 31 } })
    expect(convertRetiredRuns(minutes(0.001)).value).toMatchObject({ onFor: { seconds: 1 } })
  })

  it('a time that cannot be carried over is left as it was, and counted', () => {
    for (const duration of [undefined, 'soon', 0, 1441]) {
      const stored = [minutes(duration)]
      const result = convertRetiredRuns(stored)
      expect(result).toEqual({ value: stored, converted: 0, left: 1 })
      expect(result.value).toBe(stored)
    }
  })

  it('a template whose time is an input: the binding follows it, in the same unit', () => {
    const payload = {
      version: 1,
      body: { when, actions: [{ kind: 'command', actionId: 'timedRun.runForMinutes' }] },
      inputs: [
        { kind: 'device', key: 'lamp', label: 'Lamp' },
        { kind: 'number', key: 'howLong', label: 'Minutes' },
      ],
      bindings: [
        { kind: 'value', input: 'lamp', path: ['actions', 0, 'target'], as: 'target' },
        { kind: 'value', input: 'howLong', path: ['actions', 0, 'args', 'duration'] },
      ],
    }
    expect(AutomationTemplatePayloadSchema.safeParse(payload).success).toBe(true)
    const { value, converted, left } = convertRetiredRuns({ name: 'x', payload })
    expect({ converted, left }).toEqual({ converted: 1, left: 0 })
    expect(value).toEqual({
      name: 'x',
      payload: {
        ...payload,
        body: {
          when,
          actions: [{ kind: 'command', actionId: 'switch.on', onFor: { unit: 'minutes' } }],
        },
        bindings: [
          payload.bindings[0],
          { kind: 'value', input: 'howLong', path: ['actions', 0, 'onFor', 'seconds'] },
        ],
      },
    })
  })

  it('code is text: it is never read, and never changed', () => {
    const stored = [{ kind: 'code', code: "act('timedRun.runForMinutes', { duration: 5 })" }]
    expect(convertRetiredRuns(stored)).toEqual({ value: stored, converted: 0, left: 0 })
  })
})

describe('convertFountainRuns', () => {
  const step = (ids: readonly number[], rest: object = { onFor: { seconds: 60 } }) => ({
    kind: 'command',
    target: { kind: 'devices', ids },
    actionId: 'switch.on',
    ...rest,
  })
  const isFountain = (id: number) => id < 10

  it('only a timed "Turn on" of nothing but fountains becomes the pump', () => {
    const { value, converted } = convertFountainRuns(
      [step([1, 2]), step([1, 20]), step([20]), step([1], {})],
      isFountain,
    )
    expect(converted).toBe(1)
    expect(value).toEqual([
      { ...step([1, 2]), actionId: 'petFountain.pumpOn' },
      step([1, 20]),
      step([20]),
      step([1], {}),
    ])
    expect(convertFountainRuns(value, isFountain).converted).toBe(0)
  })

  it('a link to a fountain too', () => {
    const link = {
      templateId: 'builtin:linked-trigger',
      values: { target: 1, action: { actionId: 'switch.on' }, when: [], onFor: 60 },
    }
    expect(convertFountainRuns(link, isFountain).value).toEqual({
      ...link,
      values: { ...link.values, action: { actionId: 'petFountain.pumpOn' } },
    })
  })
})

describe('a page from before the change saves the old form (D1315)', () => {
  it('an action, a schedule and a link say what to do instead', () => {
    const step = minutes(5)
    const link = LinkedTriggerActionParamsSchema.safeParse({
      targetDeviceId: 7,
      action: { actionId: 'timedRun.runForMinutes', args: { duration: 5 } },
      sources: [{ kind: 'device-event', deviceId: 3, category: 'motion.on-motion-changed' }],
    })
    expect(link.error?.issues.map(({ message }) => message)).toContain(RETIRED_RUN_REFUSAL)
    for (const schema of [ActionStepSchema, NarrowActionStepSchema]) {
      const parsed = schema.safeParse(step)
      expect(parsed.error?.issues[0]?.message).toBe(RETIRED_RUN_REFUSAL)
    }
    expect(RETIRED_RUN_REFUSAL).toMatch(/"Turn on".*"Turn off"/)
  })
})
