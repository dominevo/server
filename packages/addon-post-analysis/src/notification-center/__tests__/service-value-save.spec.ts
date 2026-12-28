/**
 * Another administrator opens a personal rule that has a service condition in an editor and saves it
 * (planning#1662, D1301), through the form code of the admin UI and of the app. An untouched or
 * renamed rule is saved; anything that changes what it does is refused.
 */
import {
  NcRuleInputSchema,
  type NcRule,
  type NcRuleInput,
  NcRulePatchSchema,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildRuleClears,
  buildRuleInput,
  buildRulePatch,
  rulePreservedFields,
} from '../../../../addon-admin-ui/src/pages/system/rule-form-save.js'
import { ruleToForm } from '../../../../addon-admin-ui/src/pages/system/rule-form-state.js'
import { ruleSaveRequest } from '../../rn-app/form/rule-draft-source.js'
import { inputToForm } from '../../rn-app/form/rule-editor.js'
import { doesTheSame } from '../service-value-meaning.js'
import { ANNA, COVE, HIGH, openTidesCenter, ROOT, ruleInput, tides } from './support/tides-world.js'

type Opened = Awaited<ReturnType<typeof openTidesCenter>>
type Over = Partial<NcRuleInput>
interface Edit {
  readonly name?: string
  readonly priority?: 1 | 2 | 3 | 4 | 5
  readonly cooldownSec?: number
}

let opened: Opened
beforeEach(async () => {
  opened = await openTidesCenter(tides())
})
afterEach(() => opened.made.stop())

/** What the editor sends for this rule, as it arrives at the hub. */
const EDITORS = {
  'the admin UI': async (rule: NcRule, edit: Edit) => {
    const { catalog } = await opened.provider.getConditionCatalog({})
    const held = ruleToForm(rule)
    const form = { ...held, ...edit }
    return {
      patch: buildRulePatch(
        buildRuleInput(form, rulePreservedFields(rule), catalog),
        held,
        catalog,
      ),
      clear: buildRuleClears(form, catalog),
    }
  },
  'the app': async (rule: NcRule, edit: Edit) => {
    const { catalog } = await opened.viewer['nc.getConditionCatalog']({}, ROOT)
    const request = ruleSaveRequest(
      { ...inputToForm(rule), ...edit },
      { ...rule, readOnly: false },
      {
        ownTargetIds: ['t2'],
        catalog,
        isAdmin: true,
        hubKeepsSummary: true,
      },
    )
    if (request.mode !== 'update') throw new Error('the editor makes a new rule')
    return { patch: request.patch, clear: request.clear }
  },
} as const
type Editor = keyof typeof EDITORS

async function save(editor: Editor, over: Over, edit: Edit): Promise<NcRule> {
  const { rule } = await opened.viewer['nc.createRule'](
    { rule: NcRuleInputSchema.parse(ruleInput(COVE, over)) },
    { ...ANNA, isAdmin: true },
  )
  const { patch, clear } = await EDITORS[editor](rule, edit)
  const sent = NcRulePatchSchema.parse(JSON.parse(JSON.stringify(patch)))
  const saved = await opened.provider.updateRule({
    caller: ROOT,
    ruleId: rule.id,
    patch: sent,
    clear: [...clear],
  })
  return saved.rule
}

const evening = { windows: [{ days: [1, 2], startMinute: 60, endMinute: 120 }], timezone: 'UTC' }
/** Rules with what an editor writes out, leaves out or puts in another order. */
const RULES: readonly (readonly [string, Over])[] = [
  ['that says the least', {}],
  [
    'with two phones, one with texts of its own',
    {
      targets: [{ targetId: 't2', params: {} }, { targetId: 't1' }],
      targetOverrides: { t1: { template: { title: ' Sea ' }, priority: 4 }, t2: {} },
    },
  ],
  [
    'with a silence and texts',
    { throttle: { cooldownSec: 5, scope: 'rule' }, template: { title: 'Tide ' } },
  ],
  ['with a schedule', { schedule: evening, snoozeOptions: [], snoozeAllowGlobal: false }],
  [
    'with a clip at its defaults',
    { media: { clip: true, clipSpeed: 2, clipPreRollSec: 4, gif: false } },
  ],
  ['with rolls and no footage', { media: { image: 'crop', clipPreRollSec: 9, clipSpeed: 4 } }],
  [
    'with a clip of its own',
    { media: { clip: true, clipSpeed: 3, clipPostRollSec: 9, profile: 'mid' } },
  ],
  [
    'with a sound and a live view',
    { media: { audio: true, live: true, liveTransport: 'hls', liveProfile: 'mid' } },
  ],
  ['without the linked devices', { media: { devices: false } }],
  ['with actions', { actions: { onTrigger: ['a1'], onActivation: [], buttons: [] } }],
  ['that waits a moment', { groupWithinSec: 4, keepInFrontMin: 1 }],
  [
    'that asks a model first',
    {
      confirm: {
        enabled: true,
        prompt: 'a boat',
        timeoutMs: 8_000,
        onTimeout: 'fire',
        maxImagePx: 448,
      },
    },
  ],
  [
    'with a question for a model, off',
    { confirm: { enabled: false, timeoutMs: 8_000, onTimeout: 'fire', maxImagePx: 448 } },
  ],
]
const BOTH: readonly Editor[] = ['the admin UI', 'the app']
const EACH = BOTH.flatMap((editor) => RULES.map(([what, over]) => ({ editor, what, over })))

describe('a personal rule with a service condition, saved by another administrator', () => {
  it.each(EACH)('$editor, a rule $what: renamed is saved', async ({ editor, over }) => {
    expect((await save(editor, over, {})).conditions.serviceValue).toMatchObject(COVE)
    expect((await save(editor, over, { name: 'renamed' })).name).toBe('renamed')
  })

  it.each(EACH)('$editor, a rule $what: changed is refused', async ({ editor, over }) => {
    for (const edit of [{ priority: 5 }, { cooldownSec: 9 }] as const) {
      await expect(save(editor, over, edit)).rejects.toThrow(/only the owner/)
    }
  })

  it.each<readonly [string, Over]>([
    ['the picture', { media: { image: 'crop' } }],
    ['the linked devices', { media: { devices: false } }],
    ['the footage', { media: { gif: true } }],
    ['the wait', { groupWithinSec: 3 }],
    ['what stays in front', { keepInFrontMin: 5 }],
    ['no snooze buttons', { snoozeOptions: [] }],
    ['a silence for all', { snoozeAllowGlobal: true }],
    [
      'one window for every class',
      { throttle: { cooldownSec: 60, scope: 'rule-device', granularity: 'shared' } },
    ],
    ['a text', { template: { title: 'x' } }],
    ['an empty body, which leaves the drawing without its words', { template: { body: '' } }],
    ['an empty body for one phone', { targetOverrides: { t1: { template: { body: '' } } } }],
    [
      'the unit of the condition',
      { conditions: { classes: ['person'], serviceValue: { ...COVE, unit: 'ft' } } },
    ],
    ['texts of one phone', { targetOverrides: { t1: { actions: false } } }],
    ['the hours', { schedule: evening }],
    ['a condition that matches nothing', { conditions: { classes: ['person'], devices: [] } }],
    ['another class', { conditions: { classes: ['car'] } }],
    ['whom it reaches', { targetUsers: ['root'] }],
    ['an action', { actions: { onTrigger: ['a1'] } }],
  ])('a patch that sets %s is refused', async (_what, patch) => {
    const { rule } = await opened.viewer['nc.createRule']({ rule: ruleInput(COVE) }, ANNA)
    const update = { caller: ROOT, ruleId: rule.id, patch, clear: [] }
    await expect(opened.provider.updateRule(update)).rejects.toThrow(/only the owner/)
    expect(opened.made.ruleStore.get(rule.id)).toEqual(rule)
    await opened.viewer['nc.updateRule']({ ruleId: rule.id, patch }, { ...ANNA, isAdmin: true })
  })

  it('another kind of footage beside the one it has is refused', async () => {
    const { rule } = await opened.viewer['nc.createRule'](
      { rule: ruleInput(COVE, { media: { clip: true } }) },
      ANNA,
    )
    const patch = { media: { clip: true, gif: true } }
    const update = { caller: ROOT, ruleId: rule.id, patch, clear: [] }
    await expect(opened.provider.updateRule(update)).rejects.toThrow(/only the owner/)
  })

  it('a media field no resolver knows is a change', async () => {
    const { rule } = await opened.viewer['nc.createRule']({ rule: ruleInput(COVE) }, ANNA)
    const held = { ...rule, media: Object.assign({}, rule.media, { aFieldOfTomorrow: true }) }
    const isSame = (existing: NcRule) => doesTheSame(existing, { media: rule.media }, [])
    expect(isSame(rule)).toBe(true)
    expect(isSame(held)).toBe(false)
  })

  it('the admin UI removes the condition by name, and the hub lets it go', async () => {
    const { rule } = await opened.viewer['nc.createRule']({ rule: ruleInput(COVE) }, ANNA)
    const { catalog } = await opened.provider.getConditionCatalog({})
    const held = ruleToForm(rule)
    const { serviceValue: _gate, ...conditions } = held.conditions
    const input = buildRuleInput({ ...held, conditions }, rulePreservedFields(rule), catalog)
    const patch = NcRulePatchSchema.parse(
      JSON.parse(JSON.stringify(buildRulePatch(input, held, catalog))),
    )
    const saved = await opened.provider.updateRule({
      caller: ROOT,
      ruleId: rule.id,
      patch,
      clear: [],
    })
    expect(saved.rule.conditions).toEqual({ classes: ['person'] })
  })

  it('a rule of the house is anybody’s to change who may edit it', async () => {
    const { rule } = await opened.provider.createRule({ caller: ANNA, rule: ruleInput(HIGH) })
    const update = { caller: ROOT, ruleId: rule.id, patch: { priority: 5 }, clear: [] }
    expect((await opened.provider.updateRule(update)).rule.priority).toBe(5)
  })
})
