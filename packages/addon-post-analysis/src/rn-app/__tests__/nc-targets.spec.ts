import { describe, expect, it } from 'vitest'
import {
  buildInitialConfig,
  configFromStored,
  discoverReady,
  discoveryConfig,
  missingFields,
  optionsFromCandidates,
  parseConfigSchema,
  serializeConfig,
  type NcSchemaSource,
} from '../nc-target-form.js'
import { instanceOptionsFrom } from '../nc-instance-options.js'
import { makeNcTargetWrites, type NcInstanceMethod } from '../nc-target-writes.js'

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

function env(rows: Record<string, unknown>) {
  const calls: { method: NcInstanceMethod; input: Readonly<Record<string, unknown>> }[] = []
  return {
    calls,
    env: {
      call: async (method: NcInstanceMethod, input: Readonly<Record<string, unknown>>) => {
        calls.push({ method, input })
        if (method === 'getInstance') return rows[String(input.id)] ?? null
        if (method === 'createInstance') return { id: 'new1' }
        return {}
      },
    },
  }
}
const own = {
  id: 'a',
  name: 'Mine',
  kind: 'ntfy',
  enabled: true,
  formValues: { ownerUserId: 'u1' },
}
const foreign = {
  id: 'b',
  name: 'Theirs',
  kind: 'ntfy',
  enabled: true,
  formValues: { ownerUserId: 'u2' },
}

describe('own target writes', () => {
  it('stamps the owner on create and never lets config override it', async () => {
    const e = env({})
    await makeNcTargetWrites(e.env, 'u1').save({
      existing: null,
      name: 'N',
      kind: 'ntfy',
      enabled: true,
      config: { topic: 't', ownerUserId: 'evil' },
    })
    expect(e.calls[0]?.input.values).toEqual({ topic: 't', ownerUserId: 'u1' })
  })
  it('refuses to update, enable, delete or test a row owned by someone else, sending nothing', async () => {
    const e = env({ b: foreign })
    const w = makeNcTargetWrites(e.env, 'u1')
    await expect(
      w.save({ existing: { ...foreign }, name: 'x', kind: 'ntfy', enabled: true, config: {} }),
    ).rejects.toThrow(/not owned/)
    await expect(w.setEnabled('b', false)).rejects.toThrow(/not owned/)
    await expect(w.remove('b')).rejects.toThrow(/not owned/)
    await expect(w.test('b')).rejects.toThrow(/not owned/)
    await expect(w.remove('missing')).rejects.toThrow(/not owned/)
    expect(e.calls.every((c) => c.method === 'getInstance')).toBe(true)
  })
  it('acts on an own row, and reports a hub without a test procedure as untestable', async () => {
    const e = env({ a: own })
    const w = makeNcTargetWrites(
      {
        call: async (m, i) => {
          if (m === 'testInstance') throw new Error('No procedure found on path')
          return e.env.call(m, i)
        },
      },
      'u1',
    )
    await w.setEnabled('a', false)
    await w.remove('a')
    expect(e.calls.map((c) => c.method)).toEqual([
      'getInstance',
      'setInstanceEnabled',
      'getInstance',
      'deleteInstance',
    ])
    expect(await w.test('a')).toEqual({ kind: 'untestable' })
  })
  it('requires a signed-in person', () => {
    expect(() => makeNcTargetWrites(env({}).env, '')).toThrow(/authenticated/)
  })
})
