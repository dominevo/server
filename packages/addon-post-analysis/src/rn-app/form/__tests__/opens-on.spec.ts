/**
 * "Opens on" (planning#1715) without a screen: how a stored rule is read, what a save sends, and which
 * choices this form can make. The answer itself is `opens-on-choices.ts` of `@dominevo/types`.
 */
import { describe, expect, it } from 'vitest'
import {
  NcListRulesResultSchema,
  NcTargetKindsResultSchema,
  NcViewerRuleSchema,
  NcViewerTimelapseRuleSchema,
  type NcConditions,
  type NcViewerRule,
  type Target,
  type TargetKind,
} from '../nc-wire.js'
import {
  assertOpensOnLanded,
  assertTimelapseOpensOnLanded,
  NcOpensOnNotKeptError,
  NcTimelapseOpensOnNotKeptError,
} from '../nc-errors.js'
import {
  eventRuleOpensOnBlocks,
  openedViewOf,
  opensOnDeviceIds,
  type OpensOnDevice,
} from '../opens-on-model.js'
import {
  executeRuleSave,
  ruleSaveRequest,
  type RuleSaveOptions,
  type RuleSaveRequest,
} from '../rule-draft-source.js'
import { emptyRuleForm, inputToForm, type NcRuleFormState } from '../rule-editor.js'
import { timelapseRuleToForm } from '../timelapse-form.js'
import { timelapseSaveRequest } from '../timelapse-source.js'

type Raw = Readonly<Record<string, unknown>>
const STAMP = { createdBy: 'me', createdAt: 1, updatedAt: 2, readOnly: false }
const RAW: Raw = {
  ...STAMP,
  id: 'r1',
  name: 'Door',
  delivery: 'immediate',
  targets: [{ targetId: 'phone' }],
}
const stored = (over: Raw = {}): NcViewerRule => NcViewerRuleSchema.parse({ ...RAW, ...over })
const SAVE: RuleSaveOptions & { ownTargetIds: readonly string[]; isAdmin: boolean } = {
  ownTargetIds: ['phone'],
  isAdmin: true,
}

describe('reading a value a newer hub wrote', () => {
  it('costs only itself, on the rule and on one destination', () => {
    const { rules } = NcListRulesResultSchema.parse({
      rules: [
        {
          ...RAW,
          opensOn: 'hologram',
          targetOverrides: { a: { opensOn: 'hologram', priority: 4 }, b: { opensOn: null } },
        },
      ],
    })
    expect(rules).toHaveLength(1)
    expect(rules[0]?.opensOn).toBeUndefined()
    expect(rules[0]?.targetOverrides?.['a']?.priority).toBe(4)
    expect(rules[0]?.targetOverrides?.['b']?.opensOn).toBeNull()
  })

  it('a media type this app does not know costs no notifier kind', () => {
    const { kinds } = NcTargetKindsResultSchema.parse({ kinds: [kind('app', ['image', 'later'])] })
    expect(kinds[0]?.caps.attachments.mediaTypes).toEqual(['image'])
  })
})

describe('saving an event rule', () => {
  const save = (
    rule: NcViewerRule,
    over: Partial<NcRuleFormState> = {},
  ): Extract<RuleSaveRequest, { mode: 'update' }> => {
    const request = ruleSaveRequest({ ...inputToForm(rule), ...over }, rule, SAVE)
    if (request.mode !== 'update') throw new Error('an edit is an update')
    return request
  }

  it('sends the choice, and removes a stored one through `clear`', () => {
    expect(save(stored(), { opensOn: 'live' })).toMatchObject({
      patch: { opensOn: 'live' },
      clear: [],
    })
    const removed = save(stored({ opensOn: 'clip' }), { opensOn: undefined })
    expect(removed.patch).not.toHaveProperty('opensOn')
    expect(removed.clear).toEqual(['opensOn'])
  })

  it('neither sends nor removes a value it could not read, nor what a destination says', () => {
    const rule = stored({ opensOn: 'hologram', targetOverrides: { phone: { opensOn: 'debug' } } })
    const { patch, clear } = save(rule, { name: 'Gate' })
    expect(patch).not.toHaveProperty('opensOn')
    expect(patch).not.toHaveProperty('targetOverrides')
    expect(clear).toEqual([])
  })

  it('a new rule an old hub stored without the choice is adopted, with the sentence that says so', async () => {
    const adopted: string[][] = []
    const request = ruleSaveRequest({ ...inputToForm(stored()), opensOn: 'live' }, null, SAVE)
    const run = executeRuleSave(request, {
      create: async (input) => {
        assertOpensOnLanded(input, stored())
        return stored()
      },
      update: () => Promise.reject(new Error('no update expected')),
      applyAi: () => Promise.resolve(),
      adopt: (rule, noticeKey) => adopted.push([rule.id, noticeKey]),
    })
    await expect(run).rejects.toBeInstanceOf(NcOpensOnNotKeptError)
    expect(adopted).toEqual([['r1', 'v2.nc.rules.editor.opensOn.notKept']])
  })
})

describe('saving a timelapse', () => {
  const rule = (over: Raw = {}) =>
    NcViewerTimelapseRuleSchema.parse({
      ...STAMP,
      id: 't1',
      name: 'Yard',
      deviceIds: [1],
      schedule: { windows: [{ days: [1], startMinute: 0, endMinute: 60 }] },
      targets: [{ targetId: 'phone' }],
      ...over,
    })

  it('sends only the change, and removes a stored choice through `clear`', () => {
    const plain = rule()
    expect(
      timelapseSaveRequest({ ...timelapseRuleToForm(plain), opensOn: 'live' }, plain, SAVE),
    ).toMatchObject({ patch: { opensOn: 'live' }, clear: [] })
    const clip = rule({ opensOn: 'clip' })
    expect(timelapseSaveRequest(timelapseRuleToForm(clip), clip, SAVE)).toEqual({
      mode: 'unchanged',
    })
    expect(
      timelapseSaveRequest({ ...timelapseRuleToForm(clip), opensOn: undefined }, clip, SAVE),
    ).toMatchObject({ patch: {}, clear: ['opensOn'] })
    const later = rule({ opensOn: 'hologram' })
    expect(timelapseSaveRequest(timelapseRuleToForm(later), later, SAVE)).toEqual({
      mode: 'unchanged',
    })
  })

  it('an old hub that dropped the choice is told', () => {
    expect(() => assertTimelapseOpensOnLanded({ opensOn: 'live' }, rule())).toThrow(
      NcTimelapseOpensOnNotKeptError,
    )
    expect(() => assertTimelapseOpensOnLanded({}, rule())).not.toThrow()
  })
})

const DEVICES: readonly OpensOnDevice[] = [
  { id: 1, isCamera: true },
  { id: 9, isCamera: false },
  { id: 10 },
]
const form = (over: Partial<NcRuleFormState> = {}): NcRuleFormState => ({
  ...emptyRuleForm(),
  ...over,
})
const only = (...ids: number[]): Partial<NcRuleFormState> => ({
  deviceScope: { mode: 'only', include: ids, exclude: [], legacyBoth: false },
})
const system = (
  systemEvent: NonNullable<NcConditions['systemEvent']>,
): Partial<NcRuleFormState> => ({ delivery: 'system-event', conditions: { systemEvent } })

function kind(name: string, mediaTypes: readonly string[]): Raw {
  return {
    kind: name,
    label: name,
    icon: name,
    addonId: 'n',
    configSchema: {},
    supportsDiscovery: false,
    caps: {
      attachments: { mediaTypes, mode: 'url', max: 1 },
      actions: 0,
      levels: [],
      format: ['text'],
      clickUrl: false,
      sound: false,
      ttl: false,
      bodyMaxLen: 100,
    },
  }
}

describe('which choices this form can make', () => {
  const live = (
    over: Partial<NcRuleFormState>,
    devices: readonly OpensOnDevice[] | undefined = DEVICES,
  ): string | undefined => eventRuleOpensOnBlocks(form(over), devices, false).live?.reason

  it('live: a camera, several devices, every device, or a device that is not known', () => {
    for (const over of [only(1), only(1, 9), only(), {}, only(404), only(10)])
      expect(live(over)).toBeUndefined()
    expect(live(only(9))).toBe('liveNone')
    expect(eventRuleOpensOnBlocks(form(only(9)), undefined, false).live).toBeUndefined()
  })

  it('live: a sensor and an alarm may be about a camera, a backup is not', () => {
    expect(live({ ...only(9), delivery: 'device-event' })).toBeUndefined()
    expect(live(system({ kinds: ['alarm-triggered'] }))).toBeUndefined()
    expect(live(system({ kinds: ['device-offline'], deviceIds: [9] }))).toBe('liveNone')
    expect(live(system({ kinds: ['backup-completed'] }))).toBe('liveNone')
  })

  it('clip needs a clip or a GIF; debug a destination that has it, and pictures', () => {
    expect(eventRuleOpensOnBlocks(form(), DEVICES, false)).toEqual({
      clip: { reason: 'clipOff' },
      debug: { reason: 'debugRule' },
    })
    expect(eventRuleOpensOnBlocks(form({ media: { gif: true } }), DEVICES, true)).toEqual({})
    expect(
      eventRuleOpensOnBlocks(form(system({ kinds: ['device-offline'] })), DEVICES, true),
    ).toEqual({ clip: { reason: 'clipNever' }, debug: { reason: 'debugNothing' } })
  })

  it('asks the type only of the devices that decide', () => {
    expect(opensOnDeviceIds(form(only(9)))).toEqual([9])
    expect(opensOnDeviceIds(form(system({ kinds: ['alarm-triggered'], deviceIds: [9] })))).toEqual(
      [],
    )
  })

  it('an opened view: the kind that declares one, or a kind that is not described', () => {
    const target = (id: string, name: string): Target => ({
      id,
      name: id,
      kind: name,
      addonId: 'n',
      enabled: true,
      config: {},
    })
    const targets = [target('phone', 'app'), target('mail', 'mail'), target('new', 'new')]
    const { kinds } = NcTargetKindsResultSchema.parse({
      kinds: [kind('app', ['image', 'live-grant']), kind('mail', ['image'])],
    })
    const seen = (described: readonly TargetKind[] | undefined): readonly boolean[] =>
      ['phone', 'mail', 'new'].map(openedViewOf(targets, described))
    expect(seen(kinds)).toEqual([true, false, true])
    expect(seen(undefined)).toEqual([true, true, true])
  })
})
