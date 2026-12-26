import type { PersonNotifierPolicy } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  buildInitialConfig,
  configFromStored,
  fieldsOf,
  formKeys,
  hiddenLabels,
  kindsToAdd,
  discoverReady,
  discoveryConfig,
  missingFields,
  optionsFromCandidates,
  parseConfigSchema,
  secretsAgain,
  serializeConfig,
  type NcSchemaSource,
} from '../nc-target-form.js'
import { instanceOptionsFrom } from '../nc-instance-options.js'
import { makeNcTargetWrites, readOwnNotifiers } from '../nc-target-writes.js'

const kind: NcSchemaSource = {
  configSchema: {
    sections: [
      {
        fields: [
          { key: 'topic', type: 'text', label: 'Topic', required: true },
          { type: 'group', fields: [{ key: 'token', type: 'password', required: true }] },
          {
            key: 'priority',
            type: 'select',
            options: [{ value: 3 }, { value: 5, label: 'Max' }],
            default: '3',
          },
          { key: 'retries', type: 'slider', default: 2 },
          { key: 'silent', type: 'boolean' },
          {
            key: 'device',
            type: 'select',
            discoverOptions: { kind: 'x', dependsOn: ['topic'] },
          },
          {
            key: 'link',
            type: 'instance-select',
            functionCap: 'broker',
            kind: 'mqtt',
            noneLabel: 'None',
          },
          { type: 'separator' },
        ],
      },
    ],
  },
}

describe('target form', () => {
  it('flattens groups, maps slider to number, keeps discovery and instance links, drops chrome', () => {
    expect(parseConfigSchema(kind.configSchema).map((f) => [f.key, f.type])).toEqual([
      ['topic', 'text'],
      ['token', 'password'],
      ['priority', 'select'],
      ['retries', 'number'],
      ['silent', 'boolean'],
      ['device', 'select'],
      ['link', 'instance-select'],
    ])
  })
  it('reads the instance link and the discovery declaration', () => {
    const fields = parseConfigSchema(kind.configSchema)
    expect(fields.find((f) => f.key === 'link')).toMatchObject({
      functionCap: 'broker',
      instanceKind: 'mqtt',
      noneLabel: 'None',
    })
    expect(fields.find((f) => f.key === 'device')?.discover).toEqual({
      kind: 'x',
      dependsOn: ['topic'],
    })
    expect(buildInitialConfig(kind)).toMatchObject({ device: '', link: '' })
  })
  it('asks the hub only once the fields it depends on are filled, with the scalar values', () => {
    const device = parseConfigSchema(kind.configSchema).find((f) => f.key === 'device')
    if (device === undefined) throw new Error('device')
    expect(discoverReady(device, { topic: '  ' })).toBe(false)
    expect(discoverReady(device, { topic: 'a' })).toBe(true)
    expect(discoveryConfig({ topic: 'a', token: '', silent: false, n: 3, x: null })).toEqual({
      topic: 'a',
      silent: false,
      n: 3,
    })
  })
  it('turns candidates into options, dropping blank and repeated values', () => {
    expect(
      optionsFromCandidates(
        [
          { suggestedName: 'A', config: { device: 'a' } },
          { suggestedName: 'A again', config: { device: 'a' } },
          { suggestedName: 'blank', config: { device: '' } },
          { suggestedName: 'no key', config: {} },
          { suggestedName: 'B', config: { device: 'b' } },
        ],
        'device',
      ),
    ).toEqual([
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B' },
    ])
  })
  it('lists the usable instances of a cap, narrowed to a kind', () => {
    const description = {
      kinds: [
        { id: 'mqtt-broker', functionCap: 'broker', brokerKind: 'mqtt' },
        { id: 'other', functionCap: 'broker' },
      ],
    }
    const rows = [
      { id: '1', name: 'Home', kind: 'mqtt-broker' },
      { id: '2', kind: 'mqtt-broker', enabled: false },
      { id: '3', kind: 'mqtt-broker', status: { state: 'error' } },
      { id: '4', kind: 'other' },
      { id: '5', kind: 'unknown' },
    ]
    expect(instanceOptionsFrom(description, rows, 'broker', 'mqtt')).toEqual([
      { id: '1', name: 'Home' },
    ])
    expect(instanceOptionsFrom(description, rows, 'broker', undefined).map((o) => o.id)).toEqual([
      '1',
      '4',
    ])
  })
  it('a malformed schema yields no fields', () => {
    expect(parseConfigSchema(null)).toEqual([])
    expect(parseConfigSchema({ sections: 4 })).toEqual([])
  })
  it('seeds defaults, and blanks a secret on edit', () => {
    expect(buildInitialConfig(kind)).toMatchObject({ priority: '3', retries: '2', silent: false })
    expect(configFromStored(kind, { topic: 'a', token: 'SECRET', silent: true }).token).toBe('')
  })
  it('requires empty required fields, except a secret while editing', () => {
    const empty = buildInitialConfig(kind)
    expect(missingFields(kind, empty, false)).toEqual(['topic', 'token'])
    expect(missingFields(kind, empty, true)).toEqual(['topic'])
  })
  it('serializes declared keys only: no owner key, an untouched secret omitted, number parsed', () => {
    const out = serializeConfig(kind, {
      topic: 't',
      token: '',
      retries: '4',
      silent: true,
      ownerUserId: 'evil',
      priority: '5',
    })
    expect(out).toEqual({ topic: 't', retries: 4, silent: true, priority: '5' })
  })
})

describe('what a person may fill', () => {
  const forPerson = { ...kind, keys: new Set(['topic', 'silent']) }
  const vendor: PersonNotifierPolicy = {
    create: true,
    account: ['topic'],
    preferences: ['silent'],
  }

  it('a field that is not theirs is neither shown, asked for nor sent', () => {
    expect(fieldsOf(forPerson).map((f) => f.key)).toEqual(['topic', 'silent'])
    expect(missingFields(forPerson, {}, false)).toEqual(['topic'])
    expect(Object.keys(buildInitialConfig(forPerson))).toEqual(['topic', 'silent'])
    expect(serializeConfig(forPerson, { topic: 't', token: 'x', device: 'd' })).toEqual({
      topic: 't',
      silent: false,
    })
  })
  it('an administrator adds every kind, a person those that say so', () => {
    const kinds: { kind: string; person?: PersonNotifierPolicy }[] = [
      { kind: 'a', person: vendor },
      { kind: 'b', person: {} },
      { kind: 'c' },
    ]
    expect(kindsToAdd(kinds, true)).toEqual(kinds)
    expect(kindsToAdd(kinds, false).map((k) => k.kind)).toEqual(['a'])
  })
  it('the keys of the form: the kind says for a new one, the hub for an existing one', () => {
    expect(formKeys({ person: vendor }, null, true)).toBeUndefined()
    expect([...(formKeys({ person: vendor }, null, false) ?? [])]).toEqual(['topic', 'silent'])
    expect([...(formKeys({}, null, false) ?? [])]).toEqual([])
    expect([...(formKeys({ person: vendor }, { editable: ['silent'] }, false) ?? [])]).toEqual([
      'silent',
    ])
    // An answer that does not say is not a permission.
    expect([...(formKeys({ person: vendor }, {}, false) ?? [])]).toEqual([])
  })
  it('asks for the saved secrets again when the account changes, not for a preference', () => {
    const policy: PersonNotifierPolicy = {
      create: true,
      account: ['topic', 'token'],
      preferences: ['silent'],
    }
    const form = { ...kind, keys: new Set(['topic', 'token', 'silent']) }
    const target = { formValues: { topic: 'a', token: { set: true, $secret: null, v: 1 } } }
    const saved = configFromStored(form, target.formValues)
    const ask = (values: object) =>
      secretsAgain(form, policy, target, saved, { ...saved, ...values })
    expect(ask({})).toEqual([])
    expect(ask({ silent: true })).toEqual([])
    expect(ask({ topic: 'b' })).toEqual(['token'])
    expect(ask({ topic: 'b', token: ' ' })).toEqual(['token'])
    expect(ask({ topic: 'b', token: 'mine' })).toEqual([])
    // Nothing is stored: nothing to type again.
    expect(secretsAgain(form, policy, { formValues: {} }, saved, { ...saved, topic: 'b' })).toEqual(
      [],
    )
  })
  it('names what an administrator set, by its label', () => {
    expect(hiddenLabels(kind, { hidden: ['topic', 'gone'] })).toEqual(['Topic', 'gone'])
    expect(hiddenLabels(kind, {})).toEqual([])
  })
})

/** A hub that refuses the administrators' door, as it does for an ordinary person. */
function hub(answers: Readonly<Record<string, unknown>> = {}) {
  const calls: (readonly [string, unknown])[] = []
  const call = async (cap: string, method: string, input?: unknown): Promise<unknown> => {
    if (cap !== 'notificationGroups') throw new Error(`FORBIDDEN ${cap}.${method}`)
    calls.push([method, input])
    return answers[method] ?? { ok: true }
  }
  return { calls, client: { query: call, mutate: call } }
}
const own = { id: 'a', name: 'Mine', kind: 'ntfy', enabled: true, formValues: {} }

describe('own notifiers', () => {
  it('reads the rows of the person who is signed in, naming nobody', async () => {
    const row = { id: 'a', name: 'Mine', kind: 'ntfy', enabled: false }
    const said = { hidden: ['serverUrl'], editable: ['topic'] }
    const h = hub({
      listOwnNotifiers: { notifiers: [{ ...row, settings: { topic: 't' }, ...said }] },
    })
    expect(await readOwnNotifiers(h.client)).toEqual([
      { ...row, formValues: { topic: 't' }, ...said },
    ])
    expect(h.calls).toEqual([['listOwnNotifiers', {}]])
  })
  it('an answer it cannot read is an error, never an empty list', async () => {
    await expect(readOwnNotifiers(hub({ listOwnNotifiers: {} }).client)).rejects.toThrow()
  })
  it('creates, changes, switches and deletes with one call each', async () => {
    const h = hub()
    const w = makeNcTargetWrites(h.client)
    const form = { name: 'N', kind: 'ntfy', enabled: false, config: { topic: 't' } }
    await w.save({ existing: null, ...form })
    await w.save({ existing: own, ...form })
    await w.setEnabled('a', true)
    await w.remove('a')
    expect(h.calls).toEqual([
      ['createOwnNotifier', { name: 'N', kind: 'ntfy', settings: { topic: 't' }, enabled: false }],
      [
        'updateOwnNotifier',
        { notifierId: 'a', name: 'N', settings: { topic: 't' }, enabled: false },
      ],
      ['updateOwnNotifier', { notifierId: 'a', enabled: true }],
      ['deleteOwnNotifier', { notifierId: 'a' }],
    ])
  })
  it.each([
    [{ outcome: 'delivered' }, { kind: 'ok' }],
    [
      { outcome: 'failed', reason: 'refused', error: 'no' },
      { kind: 'failed', reason: 'refused', error: 'no' },
    ],
    [{ outcome: 'failed' }, { kind: 'failed', reason: 'not-delivered', error: null }],
    [{ outcome: 'untestable' }, { kind: 'untestable' }],
  ])('a test that answers %o reads %o', async (answer, outcome) => {
    const h = hub({ testOwnNotifier: answer })
    expect(await makeNcTargetWrites(h.client).test('a')).toEqual(outcome)
    expect(h.calls).toEqual([['testOwnNotifier', { notifierId: 'a' }]])
  })
})
