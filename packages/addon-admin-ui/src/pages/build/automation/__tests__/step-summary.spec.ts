/**
 * The one-line summary of a step: what it DOES, from its data. Run against the
 * real English catalog, so a key that is missing fails here.
 */
import type { AutomationAction, AutomationWhen, OnForSpec } from '@dominevo/types'
import { createInstance } from 'i18next'
import { beforeAll, describe, expect, it } from 'vitest'
import en from '../../../../i18n/en.json'
import type { AutomationDevice } from '../automation-data'
import { type StepSummaryContext, stepSummary, stepSummaryTokens } from '../step-summary'

const devices: readonly AutomationDevice[] = [
  { id: 1, name: 'Kitchen light', stableId: 'a', type: 'light' },
  { id: 2, name: 'Summer', stableId: 'b', type: 'switch' },
  { id: 3, name: 'Bedroom blind', stableId: 'c', type: 'cover' },
]

let ctx: StepSummaryContext

beforeAll(async () => {
  const i18n = createInstance()
  await i18n.init({
    lng: 'en',
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false },
  })
  ctx = {
    t: i18n.getFixedT('en'),
    locale: 'en',
    devices,
    words: {
      deviceName: (id) => devices.find((d) => d.id === id)?.name ?? `#${String(id)}`,
      triggerDevice: 'the device that triggered this run',
      roundDevice: 'the device of this round',
      someDevices: 'the matching devices',
    },
    leafKindLabel: (kind) => kind,
  }
})

const summerOn: AutomationWhen = {
  kind: 'device-is',
  deviceId: 2,
  cap: 'switch',
  fieldPath: 'on',
  operator: 'eq',
  value: true,
}

describe('stepSummary', () => {
  it('says how long a wait is, in plain units', () => {
    expect(stepSummary({ kind: 'wait', seconds: 300 }, ctx)).toBe('Wait 5 min')
    expect(stepSummary({ kind: 'wait', seconds: 90 }, ctx)).toBe('Wait 1 min 30 s')
    expect(stepSummary({ kind: 'wait', seconds: 3600 }, ctx)).toBe('Wait 1 h')
  })

  it('names the device a command acts on', () => {
    const step: AutomationAction = {
      kind: 'command',
      target: { kind: 'devices', ids: [1] },
      actionId: 'switch.on',
    }
    const text = stepSummary(step, ctx)
    expect(text).toContain('Kitchen light')
    expect(text).not.toContain('{device}')
  })

  it('says when a "Turn on" goes off again', () => {
    const on = (onFor?: OnForSpec): AutomationAction => ({
      kind: 'command',
      target: { kind: 'devices', ids: [1] },
      actionId: 'switch.on',
      ...(onFor === undefined ? {} : { onFor }),
    })
    expect(stepSummary(on(), ctx)).toBe('Turn on Kitchen light')
    expect(stepSummary(on({ seconds: 300 }), ctx)).toBe(
      'Turn on Kitchen light · off again after 5m',
    )
    expect(stepSummary(on({ seconds: 60, whenAreaEmpty: true }), ctx)).toBe(
      'Turn on Kitchen light · off again 1m after the area is empty',
    )
    expect(stepSummary(on({ seconds: { $var: 'minutes' }, unit: 'minutes' }), ctx)).toContain(
      '{minutes}',
    )
  })

  it('keeps the unit of a number in the sentence and marks device and value', () => {
    const step: AutomationAction = {
      kind: 'command',
      target: { kind: 'devices', ids: [3] },
      actionId: 'cover.position',
      args: { position: 60 },
    }
    expect(stepSummary(step, ctx)).toBe('Move Bedroom blind to 60% open')
    const tokens = stepSummaryTokens(step, ctx)
    expect(tokens.filter((t) => t.kind === 'device').map((t) => t.text)).toEqual(['Bedroom blind'])
    expect(tokens.filter((t) => t.kind === 'value').map((t) => t.text)).toEqual(['60%'])
  })

  it('leads with the condition of a guarded step', () => {
    const step: AutomationAction = { kind: 'wait', seconds: 5, if: summerOn }
    expect(stepSummary(step, ctx)).toBe('If Summer is on · Wait 5 s')
  })

  it('reads a state and its value by their names, and an unnamed one as it is stored', () => {
    const lock: AutomationWhen = {
      kind: 'device-is',
      deviceId: 2,
      cap: 'lock-control',
      fieldPath: 'state',
      operator: 'eq',
      value: 'unlocked',
    }
    expect(stepSummary({ kind: 'wait', seconds: 5, if: lock }, ctx)).toBe(
      'If Summer · Lock state = Unlocked · Wait 5 s',
    )
    const several: AutomationWhen = { ...lock, operator: 'in', value: ['locked', 'E-42'] }
    expect(stepSummary({ kind: 'wait', seconds: 5, if: several }, ctx)).toBe(
      'If Summer · Lock state ∈ Locked, E-42 · Wait 5 s',
    )
    const unnamed: AutomationWhen = { ...lock, cap: 'no-such-cap', fieldPath: 'deep.code' }
    expect(stepSummary({ kind: 'wait', seconds: 5, if: unnamed }, ctx)).toBe(
      'If Summer · code = unlocked · Wait 5 s',
    )
  })

  it('counts what a block holds and spells out a notification', () => {
    expect(
      stepSummary(
        { kind: 'notify', targetId: 'n', title: 'Door open', body: 'The front door' },
        ctx,
      ),
    ).toBe('Notify: Door open')
    expect(
      stepSummary(
        {
          kind: 'notify',
          targetId: 'n',
          body: 'Fault',
          buttons: [{ label: 'Restart', deviceId: 5, actionId: 'workload.restart' }],
        },
        ctx,
      ),
    ).toBe('Notify: Fault, with 1 button')
    expect(
      stepSummary(
        { kind: 'repeat', loop: { by: 'count', count: 3 }, steps: [{ kind: 'wait', seconds: 1 }] },
        ctx,
      ),
    ).toBe('Repeat 3 times')
  })

  it('says a command with nothing chosen has to be chosen', () => {
    expect(
      stepSummary({ kind: 'command', target: { kind: 'devices', ids: [] }, actionId: '' }, ctx),
    ).toBe('Choose a device command')
  })

  it('a bound number reads as the variable, with the unit', () => {
    expect(stepSummary({ kind: 'wait', seconds: { $var: 'minutes' }, unit: 'minutes' }, ctx)).toBe(
      'Wait {minutes} min',
    )
    expect(stepSummary({ kind: 'wait', seconds: 5, unit: 'hours' }, ctx)).toBe('Wait 5 h')
    expect(
      stepSummary(
        { kind: 'repeat', loop: { by: 'count', count: { $var: 'tries' } }, steps: [] },
        ctx,
      ),
    ).toBe('Repeat {tries} times')
  })
})
