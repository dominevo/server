/**
 * What a person who may only READ a house rule is told (planning#1504): the rule, never the phones
 * of other people it sends to.
 */
import {
  AppRuleListSchema,
  AppRuleSourcesSchema,
  type AppRuleTargets,
  type INotificationSourceProvider,
  type RuleKind,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { ADMIN, ANNA, draft, kind, rule, target as knownTarget, world } from './door-world.js'

const PHONE = 'bob-phone'
/** What the door itself writes on every kind (planning#1636). */
const stamped = { defaultDelivery: { keepInFrontMin: 0 } }
const NOT_SHOWN: AppRuleTargets = { kind: 'not-shown' }
const readable = kind({
  level: 'admin',
  houseRules: 'readable',
  defaults: { minutes: 10, phones: [PHONE] },
  targetFields: ['phones'],
})
const config = (over: Record<string, unknown>) =>
  rule('h', null, { config: { minutes: 5, ...over }, targets: { kind: 'ids', ids: [PHONE] } })

describe('a house rule a person may only read', () => {
  it.each([
    ['in a declared field', { phones: [PHONE] }, { minutes: 5 }],
    ['of a field that names no known target', { phones: ['long-gone'] }, { minutes: 5 }],
    ['in a target field of the form that is not declared', { targets: ['x'] }, { minutes: 5 }],
    [
      'in a nested one, whose neighbours stay',
      { where: { targets: ['x'], room: 'hall' } },
      { minutes: 5, where: { room: 'hall' } },
    ],
    ['in a field nobody declared', { extra: PHONE, more: [PHONE] }, { minutes: 5 }],
    [
      'as a key, or deep in a list',
      { per: { [PHONE]: { loud: true } }, steps: [{ to: PHONE, wait: 1 }] },
      { minutes: 5, per: {}, steps: [{ wait: 1 }] },
    ],
  ])('says nothing of a target %s', async (_where, over, shown) => {
    const { door } = world({ kinds: [readable], rules: [config(over)] })
    const list = await door.list({ caller: ANNA })
    expect(list.rules).toMatchObject([{ id: 'h', targets: NOT_SHOWN, readOnly: true }])
    expect(list.rules[0]?.config).toEqual(shown)
    expect(JSON.stringify(list)).not.toContain(PHONE)
    expect(AppRuleListSchema.parse(list)).toEqual(list)
    const [forAdmin] = (await door.list({ caller: ADMIN })).rules
    expect(forAdmin).toMatchObject({ config: over, targets: { kind: 'ids', ids: [PHONE] } })
  })

  it('that sends to nobody is not told apart', async () => {
    const { door } = world({ kinds: [readable], rules: [rule('h', null)] })
    expect((await door.list({ caller: ANNA })).rules).toMatchObject([{ targets: NOT_SHOWN }])
  })

  it('has a kind whose defaults say nothing of them either, and that an app can read', async () => {
    const { door } = world({ kinds: [readable] })
    const read = await door.listSources({ caller: ANNA })
    expect(read.sources[0]?.kinds[0]?.defaults).toEqual({ minutes: 10 })
    expect(AppRuleSourcesSchema.parse(read)).toEqual(read)
    const [forAdmin] = (await door.listSources({ caller: ADMIN })).sources
    expect(forAdmin?.kinds[0]?.defaults).toEqual({ minutes: 10, phones: [PHONE] })
  })

  it('of a personal kind too, whose own rules stay whole', async () => {
    const own = rule('mine', 'anna', {
      config: { phones: ['t-anna'] },
      targets: { kind: 'ids', ids: ['t-anna'] },
    })
    const { door } = world({
      kinds: [{ ...readable, level: 'personal' }],
      rules: [own, config({ phones: [PHONE] })],
    })
    const { rules } = await door.list({ caller: ANNA })
    expect(rules).toMatchObject([
      { id: 'mine', config: own.config, targets: own.targets },
      { id: 'h', config: { minutes: 5 }, targets: NOT_SHOWN },
    ])
  })
})

describe('the form of a kind whose house rules a person only reads', () => {
  const TABLET = 'hall-tablet'
  const NAME = 'Bob’s phone'
  const target = { type: 'notification-target-multiselect' as const, label: 'To' }
  const secretive = kind({
    level: 'admin',
    houseRules: 'readable',
    targetFields: ['phones', 'extra', 'onlyInForm'],
    deviceFields: ['windows'],
    defaults: { minutes: 10, windows: [], extra: [TABLET], copy: PHONE, calm: 'x' },
    form: {
      sections: [
        {
          id: 'what',
          title: 'What',
          fields: [
            { type: 'number', key: 'minutes', label: 'Minutes', default: 10 },
            // One record per place a value can hide in; the fields themselves stay.
            { type: 'text', key: 'note', label: 'Note', default: PHONE, placeholder: 'Any' },
            {
              type: 'select',
              key: 'room',
              label: 'Room',
              options: [
                { value: 'hall', label: 'Hall' },
                { value: PHONE, label: NAME },
              ],
              defaultByCountry: { IT: PHONE },
            },
            {
              type: 'boolean',
              key: 'loud',
              label: 'Loud',
              showWhen: { field: 'phones', includes: 'someone-else' },
            },
            {
              type: 'editable-array',
              key: 'steps',
              label: 'Steps',
              itemFields: [
                { ...target, key: 'stepTo', default: [TABLET] },
                { type: 'number', key: 'wait', label: 'Wait' },
              ],
              defaultItem: { stepTo: [TABLET], wait: 1 },
            },
            {
              type: 'sub-tabs',
              key: 'tabs',
              label: 'Tabs',
              tabs: [
                {
                  id: 'one',
                  label: 'One',
                  fields: [
                    { ...target, key: 'inTab' },
                    { type: 'number', key: 'rest', label: 'Rest' },
                  ],
                },
              ],
            },
          ],
        },
        {
          id: 'where',
          title: 'Where',
          fields: [
            { ...target, key: 'targets', default: [PHONE] },
            {
              type: 'multiselect',
              key: 'phones',
              label: 'Phones',
              default: [PHONE],
              options: [
                { value: PHONE, label: NAME },
                { value: TABLET, label: 'Hall tablet of Bob' },
              ],
            },
            { type: 'text', key: 'onlyInForm', label: 'Address' },
          ],
        },
      ],
    },
  })
  const expected = {
    sections: [
      {
        id: 'what',
        title: 'What',
        fields: [
          { type: 'number', key: 'minutes', label: 'Minutes', default: 10 },
          { type: 'text', key: 'note', label: 'Note', placeholder: 'Any' },
          {
            type: 'select',
            key: 'room',
            label: 'Room',
            options: [{ value: 'hall', label: 'Hall' }],
            defaultByCountry: {},
          },
          { type: 'boolean', key: 'loud', label: 'Loud' },
          {
            type: 'editable-array',
            key: 'steps',
            label: 'Steps',
            itemFields: [{ type: 'number', key: 'wait', label: 'Wait' }],
            defaultItem: { wait: 1 },
          },
          {
            type: 'sub-tabs',
            key: 'tabs',
            label: 'Tabs',
            tabs: [
              {
                id: 'one',
                label: 'One',
                fields: [{ type: 'number', key: 'rest', label: 'Rest' }],
              },
            ],
          },
        ],
      },
    ],
  }

  it('has no target field, no value of one, and nothing else that names one', async () => {
    const { door } = world({ kinds: [secretive] })
    const read = await door.listSources({ caller: ANNA })
    const shown = read.sources[0]?.kinds[0]
    expect(shown?.form).toEqual(expected)
    expect(shown?.defaults).toEqual({ minutes: 10, windows: [], calm: 'x' })
    for (const secret of [PHONE, TABLET, 'Bob', 'someone-else']) {
      expect(JSON.stringify(read.sources)).not.toContain(secret)
    }
  })

  it('is still a kind an app can read, with its device fields', async () => {
    const { door } = world({ kinds: [secretive] })
    const read = await door.listSources({ caller: ANNA })
    expect(read.sources[0]?.status).toBe('ok')
    expect(AppRuleSourcesSchema.parse(read)).toEqual(read)
    expect(read.sources[0]?.kinds[0]).toMatchObject({ targetFields: [], deviceFields: ['windows'] })
  })

  it('is whole for whoever may use the kind', async () => {
    const personal: RuleKind = { ...secretive, level: 'personal' }
    const { door } = world({ kinds: [personal] })
    for (const caller of [ANNA, ADMIN]) {
      const read = await door.listSources({ caller })
      expect(read.sources[0]?.kinds[0]).toEqual({ ...personal, ...stamped })
    }
  })

  it('a target field named like a part of a form takes no part of the form with it', async () => {
    const odd = kind({
      level: 'admin',
      houseRules: 'readable',
      targetFields: ['label'],
      defaults: { minutes: 10, label: [PHONE] },
    })
    const { door } = world({ kinds: [odd] })
    const read = await door.listSources({ caller: ANNA })
    const fields = read.sources[0]?.kinds[0]?.form.sections[0]?.fields
    expect(fields).toEqual([{ type: 'number', key: 'minutes', label: 'Minutes' }])
  })

  /** One switch per phone, one tab per phone, one section per phone. */
  const perPhone = kind({
    level: 'admin',
    houseRules: 'readable',
    targetFields: ['phones'],
    deviceFields: ['windows', PHONE],
    defaults: { minutes: 10, windows: [], phones: [PHONE], [PHONE]: true },
    form: {
      sections: [
        {
          id: 'main',
          title: 'Main',
          fields: [
            { type: 'number', key: 'minutes', label: 'Minutes' },
            { type: 'boolean', key: PHONE, label: NAME },
            { type: 'boolean', key: `per.${PHONE}`, label: NAME },
            { type: 'boolean', key: 'loud', label: 'Loud', showWhen: { field: `per.${PHONE}` } },
            {
              type: 'sub-tabs',
              key: 'tabs',
              label: 'Tabs',
              tabs: [
                {
                  id: 'all',
                  label: 'All',
                  fields: [{ type: 'number', key: 'rest', label: 'Rest' }],
                },
                {
                  id: PHONE,
                  label: NAME,
                  fields: [{ type: 'number', key: 'wait', label: 'Wait' }],
                },
              ],
            },
          ],
        },
        {
          id: PHONE,
          title: NAME,
          fields: [{ type: 'number', key: 'volume', label: 'Volume' }],
        },
      ],
    },
  })

  it('has no field, tab or section that is itself named by a target', async () => {
    const { door } = world({
      kinds: [perPhone],
      rules: [config({ [PHONE]: [], per: { [PHONE]: true } })],
    })
    const read = await door.listSources({ caller: ANNA })
    const shown = read.sources[0]?.kinds[0]
    expect(shown?.form.sections).toEqual([
      {
        id: 'main',
        title: 'Main',
        fields: [
          { type: 'number', key: 'minutes', label: 'Minutes' },
          { type: 'boolean', key: 'loud', label: 'Loud' },
          {
            type: 'sub-tabs',
            key: 'tabs',
            label: 'Tabs',
            tabs: [
              { id: 'all', label: 'All', fields: [{ type: 'number', key: 'rest', label: 'Rest' }] },
            ],
          },
        ],
      },
    ])
    expect(shown?.defaults).toEqual({ minutes: 10, windows: [] })
    expect((await door.list({ caller: ANNA })).rules[0]?.config).toEqual({ minutes: 5, per: {} })
    expect(JSON.stringify(read.sources)).not.toContain('Bob')
  })

  it('names only fields that are left in its form or its defaults', async () => {
    const { door } = world({ kinds: [perPhone] })
    const read = await door.listSources({ caller: ANNA })
    expect(read.sources[0]?.kinds[0]).toMatchObject({ deviceFields: ['windows'], targetFields: [] })
    // The contract refuses a kind that names a field it does not have, and an app does too.
    expect(AppRuleSourcesSchema.parse(read)).toEqual(read)
  })

  const HALL = { ...knownTarget('hall-phone', 'bob'), name: NAME }
  /** Nothing in it says that `room` holds a phone. */
  const undeclared = kind({
    level: 'admin',
    houseRules: 'readable',
    deviceFields: ['windows', 'room'],
    defaults: { minutes: 10, windows: [], room: HALL.id },
    form: {
      sections: [
        {
          id: 'main',
          title: 'Main',
          fields: [
            { type: 'number', key: 'minutes', label: 'Minutes' },
            {
              type: 'select',
              key: 'room',
              label: 'Room',
              options: [{ value: HALL.id, label: NAME }],
            },
          ],
        },
      ],
    },
  })

  it('does not name a target the hub knows, declared by the kind or not', async () => {
    const { door } = world({ kinds: [undeclared], read: { targets: [HALL], unreadable: [] } })
    const read = await door.listSources({ caller: ANNA })
    const shown = read.sources[0]?.kinds[0]
    expect(shown?.form.sections[0]?.fields).toEqual([
      { type: 'number', key: 'minutes', label: 'Minutes' },
      { type: 'select', key: 'room', label: 'Room', options: [] },
    ])
    expect(shown?.defaults).toEqual({ minutes: 10, windows: [] })
    expect(AppRuleSourcesSchema.parse(read)).toEqual(read)
  })

  it.each([
    ['could not be read', new Error('off')],
    ['were read in part', { targets: [], unreadable: [{ addonId: 'notifiers', error: 'off' }] }],
  ])('is empty while the targets %s, and whole for whoever may use it', async (_why, targets) => {
    const { door, lines } = world({ kinds: [undeclared], read: targets })
    const read = await door.listSources({ caller: ANNA })
    const shown = read.sources[0]?.kinds[0]
    expect(shown).toMatchObject({ form: { sections: [] }, defaults: {}, deviceFields: [] })
    expect(AppRuleSourcesSchema.parse(read)).toEqual(read)
    expect(lines('warn').join()).toContain('without its form')
    const forAdmin = await door.listSources({ caller: ADMIN })
    expect(forAdmin.sources[0]?.kinds[0]).toEqual({ ...undeclared, ...stamped })
  })
})

describe('"not shown" is the door’s word only', () => {
  const said = Object.assign(rule('r-anna', 'anna'), { targets: NOT_SHOWN })

  it('an addon that lists it has a rule that cannot be read', async () => {
    const listRules = async () => ({ rules: [said, rule('r-2', 'anna')] })
    const { door } = world({ provider: { listRules } })
    const list = await door.list({ caller: ANNA })
    expect(list.rules.map((r) => r.id)).toEqual(['r-2'])
    expect(list.sources).toEqual([{ addonId: 'words', status: 'partial', skipped: 1 }])
  })

  it('a save or a test that sends it for a target field is refused', async () => {
    const { door, calls } = world({ kinds: [kind({ canTest: true })] })
    for (const sent of [{ targets: NOT_SHOWN }, { where: { targets: NOT_SHOWN } }]) {
      const input = { ...draft, config: sent, caller: ANNA }
      expect(await door.save(input)).toMatchObject({ code: 'target-not-allowed' })
      expect(await door.test(input)).toMatchObject({ code: 'target-not-allowed' })
    }
    expect(calls).toEqual([])
  })
})

it('a declared target field is judged on a save, whatever the form calls it', async () => {
  const phones = kind({ defaults: { phones: [] }, targetFields: ['phones'] })
  const { door, calls } = world({ kinds: [phones] })
  const input = { ...draft, config: { phones: ['nobody-knows'] }, caller: ANNA }
  expect(await door.save(input)).toMatchObject({ code: 'target-not-allowed' })
  expect(calls).toEqual([])
})

it('an unreadable rule with no owner is not known to a person who names it', async () => {
  const listRules: INotificationSourceProvider['listRules'] = async () => ({
    rules: [],
    unreadable: [{ id: 'r-lost' }],
  })
  const { door } = world({ provider: { listRules } })
  const ref = { addonId: 'words', id: 'r-lost' }
  for (const caller of [ANNA, ADMIN]) {
    const expected = caller === ANNA ? { status: 'not-found' } : { code: 'rule-unreadable' }
    expect(await door.delete({ ...ref, caller })).toMatchObject(expected)
    expect(await door.setEnabled({ ...ref, enabled: true, caller })).toMatchObject(expected)
    expect(await door.save({ ...draft, id: 'r-lost', caller })).toMatchObject(expected)
  }
})
