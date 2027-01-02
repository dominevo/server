/**
 * Every route of the notification centre, and who may use it on a personal rule while the rule has a
 * service condition (planning#1662, D1301): what the rule does is its owner's. A route nobody
 * classified here fails, so a new one is decided on before it ships.
 */
import { notificationRulesCapability, type NcRule } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type NcActions, ncActions } from '../nc-actions.js'
import { ANNA, COVE, HIGH, openTidesCenter, ROOT, ruleInput, tides } from './support/tides-world.js'

type Writes =
  /** Reads, tests or previews: nothing of a rule changes. */
  | 'no rule'
  /** Makes a rule of the caller's own, or of the house. */
  | 'a new rule'
  /** A summary, timelapse, calendar or alarm record: none has a service condition. */
  | 'another kind'
  /** The name, the tags, whether it is on, or its end. */
  | 'anybody'
  /** The owner alone while the condition is there. */
  | 'owner'
  /** The caller's own phone or own silence; the owner alone for the others. */
  | 'own part'

type CapMethod = keyof typeof notificationRulesCapability.methods

const ACTIONS = {
  'nc.listRules': 'no rule',
  'nc.getConditionCatalog': 'no rule',
  'nc.getTemplateCatalog': 'no rule',
  'nc.previewTemplate': 'no rule',
  'nc.createRule': 'a new rule',
  'nc.updateRule': 'owner',
  'nc.deleteRule': 'anybody',
  'nc.discardPending': 'owner',
  'nc.setRuleTargetEnabled': 'own part',
  'nc.getRuleAi': 'no rule',
  'nc.setRuleAi': 'owner',
  'nc.getAlarmStatus': 'no rule',
  'nc.armAlarm': 'another kind',
  'nc.armAlarmAnyway': 'another kind',
  'nc.disarmAlarm': 'another kind',
  'nc.bypassAlarmInput': 'another kind',
  'nc.listPrunes': 'no rule',
  'nc.getAlarmConfig': 'no rule',
  'nc.getAlarmSensors': 'no rule',
  'nc.setAlarmConfig': 'another kind',
  'nc.listAiProfiles': 'no rule',
  'nc.listTrackGroups': 'no rule',
  'nc.listSnoozes': 'no rule',
  'nc.createSnooze': 'own part',
  'nc.listHistory': 'no rule',
  'nc.cancelSnooze': 'no rule',
  'nc.injectTestEvent': 'no rule',
  'nc.testRule': 'no rule',
  'nc.getRuleStatus': 'no rule',
  'nc.listTimelapseRules': 'no rule',
  'nc.upsertTimelapseRule': 'another kind',
  'nc.deleteTimelapseRule': 'another kind',
  'nc.testTimelapseRule': 'another kind',
  'nc.listSummaryRules': 'no rule',
  'nc.upsertSummaryRule': 'another kind',
  'nc.deleteSummaryRule': 'another kind',
  'nc.listCalendarEventsRules': 'no rule',
  'nc.deleteCalendarEventsRule': 'another kind',
  'nc.testSummaryRule': 'another kind',
  'nc.getTexts': 'no rule',
  'nc.setLanguage': 'another kind',
  'nc.setTextOverrides': 'another kind',
  'nc.listArtifacts': 'no rule',
  'nc.getArtifact': 'no rule',
  'nc.deleteArtifact': 'another kind',
} as const satisfies Record<keyof NcActions, Writes>

const METHODS = {
  listRules: 'no rule',
  listServiceMentions: 'no rule',
  getRule: 'no rule',
  createRule: 'a new rule',
  updateRule: 'owner',
  deleteRule: 'anybody',
  setRuleEnabled: 'anybody',
  listRuleTags: 'no rule',
  setRuleTags: 'anybody',
  getClipRetentionAsks: 'no rule',
  listDeviceMutes: 'no rule',
  // of a camera, whichever rule would speak of it
  setDeviceMuted: 'another kind',
  listMyDeviceStops: 'no rule',
  // of a camera, on the phones of the person who asks
  setMyDeviceStop: 'another kind',
  testRule: 'no rule',
  previewStateSummary: 'no rule',
  getStandingState: 'no rule',
  getConditionCatalog: 'no rule',
  getTemplateCatalog: 'no rule',
  previewTemplate: 'no rule',
  getHistory: 'no rule',
  getRuleLastRuns: 'no rule',
  resolveArtifactUrl: 'no rule',
  mintDeviceCommandButtons: 'no rule',
  produceTestMedia: 'no rule',
  // the button of a notification that reached the person who presses it
  applyPushAction: 'no rule',
  listSnoozes: 'no rule',
  createSnooze: 'own part',
  cancelSnooze: 'no rule',
  // of a device, on the phones of the person who asks
  silenceRowDevice: 'another kind',
  previewRowDeviceRemoval: 'no rule',
  listRuleDeviceScopes: 'no rule',
  // the device list of a rule of system events, written through `updateRule`: the owner is judged there
  removeRowDeviceFromRule: 'another kind',
  undoRuleDeviceChange: 'another kind',
  restoreRuleDevice: 'another kind',
  getAlarmConfig: 'no rule',
  setAlarmConfig: 'another kind',
  createAlarmProfile: 'another kind',
  renameAlarmProfile: 'another kind',
  deleteAlarmProfile: 'another kind',
  activateAlarmProfile: 'another kind',
  getAlarmSensors: 'no rule',
} as const satisfies Record<CapMethod, Writes>

type NameOf<T extends Record<string, Writes>, W extends Writes> = {
  [K in keyof T]: T[K] extends W ? K : never
}[keyof T]
type Opened = Awaited<ReturnType<typeof openTidesCenter>>
type Who = typeof ROOT
/** One call on the rule; `others`: it is about somebody else's part of it. */
type Call = (opened: Opened, rule: NcRule, who: Who, others: boolean) => Promise<unknown>

const patch = { priority: 5 }
const silence = (rule: NcRule, global: boolean) =>
  ({ scope: 'rule', ruleId: rule.id, durationMinutes: 5, global }) as const

const CALLS: Record<NameOf<typeof ACTIONS, 'owner' | 'own part' | 'anybody'>, Call> = {
  'nc.updateRule': ({ viewer }, { id }, who) => viewer['nc.updateRule']({ ruleId: id, patch }, who),
  'nc.discardPending': ({ viewer }, { id }, who) =>
    viewer['nc.discardPending']({ ruleId: id }, { ...who, isAdmin: true }),
  'nc.setRuleAi': async ({ viewer }, { id }, who) => {
    // set and cleared alike: the first answer is the test's, whichever refuses
    await viewer['nc.setRuleAi']({ ruleId: id, ai: { enabled: true } }, who)
    await viewer['nc.setRuleAi']({ ruleId: id, ai: null }, who)
  },
  'nc.setRuleTargetEnabled': ({ viewer }, { id }, who, others) =>
    viewer['nc.setRuleTargetEnabled'](
      { ruleId: id, targetId: others ? 't2' : 't1', enabled: false },
      { ...who, isAdmin: true },
    ),
  'nc.createSnooze': ({ viewer }, rule, who, others) =>
    viewer['nc.createSnooze']({ snooze: silence(rule, others) }, { ...who, isAdmin: true }),
  'nc.deleteRule': ({ viewer }, { id }, who) => viewer['nc.deleteRule']({ ruleId: id }, who),
}

const METHOD_CALLS: Record<NameOf<typeof METHODS, 'owner' | 'own part' | 'anybody'>, Call> = {
  updateRule: ({ provider }, { id }, who) =>
    provider.updateRule({ ruleId: id, patch, caller: who }),
  createSnooze: ({ provider }, rule, who, others) =>
    provider.createSnooze({
      snooze: silence(rule, others),
      caller: { ...who, isAdmin: true, interactive: true },
    }),
  deleteRule: ({ provider }, { id }) => provider.deleteRule({ ruleId: id }),
  setRuleEnabled: ({ provider }, { id }) => provider.setRuleEnabled({ ruleId: id, enabled: false }),
  setRuleTags: ({ provider }, { id }) =>
    provider.setRuleTags({ kind: 'event', ruleId: id, tags: ['sea'] }),
}

const OWNER_ONLY = /only the owner/

describe('who writes on a personal rule with a service condition', () => {
  let opened: Opened
  beforeEach(async () => {
    opened = await openTidesCenter(tides())
  })
  afterEach(() => opened.made.stop())

  const ruleOf = async (who: Who, gate = COVE): Promise<NcRule> =>
    (await opened.viewer['nc.createRule']({ rule: ruleInput(gate) }, who)).rule

  it('every action and every method is classified', () => {
    expect(Object.keys(ACTIONS).toSorted()).toEqual(Object.keys(ncActions).toSorted())
    expect(Object.keys(METHODS).toSorted()).toEqual(
      Object.keys(notificationRulesCapability.methods).toSorted(),
    )
  })

  const routes = [
    ...Object.entries(CALLS).map(([name, call]) => ({ name, call, writes: writesOf(name) })),
    ...Object.entries(METHOD_CALLS).map(([name, call]) => ({ name, call, writes: writesOf(name) })),
  ]
  function writesOf(name: string): Writes | undefined {
    return Object.entries({ ...ACTIONS, ...METHODS }).find(([key]) => key === name)?.[1]
  }

  it.each(routes)('$name: $writes', async ({ call, writes }) => {
    const annas = await ruleOf(ANNA)
    const isRefused = writes === 'owner' || writes === 'own part'
    if (isRefused) {
      await expect(call(opened, annas, ROOT, true)).rejects.toThrow(OWNER_ONLY)
      expect(opened.made.ruleStore.get(annas.id)).toEqual(annas)
      expect(opened.made.ruleAiStore.get(annas.id)).toBeUndefined()
      await call(opened, annas, ANNA, true)
    }
    if (writes !== 'owner') await call(opened, await ruleOf(ANNA), ROOT, false)
    // without the condition an administrator edits a personal rule, as ever
    const { rule: plain } = await opened.viewer['nc.createRule']({ rule: ruleInput() }, ANNA)
    await call(opened, plain, ROOT, true)
    // a rule of the house has no owner to ask
    const house = ruleInput(HIGH)
    const { rule } = await opened.provider.createRule({ caller: ROOT, rule: house })
    await call(opened, rule, ROOT, true)
  })

  it('the AI text of a rule that has one is cleared by its owner alone', async () => {
    const { id: ruleId } = await ruleOf(ANNA)
    await opened.viewer['nc.setRuleAi']({ ruleId, ai: { enabled: true } }, ANNA)
    await expect(opened.viewer['nc.setRuleAi']({ ruleId, ai: null }, ROOT)).rejects.toThrow(
      OWNER_ONLY,
    )
    expect(opened.made.ruleAiStore.get(ruleId)).toEqual({ enabled: true })
  })
})
