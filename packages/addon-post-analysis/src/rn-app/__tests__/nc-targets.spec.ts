import { describe, expect, it } from 'vitest'
import {
  buildInitialConfig,
  configFromStored,
  missingFields,
  parseConfigSchema,
  serializeConfig,
  type NcSchemaSource,
} from '../nc-target-form.js'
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
          { key: 'device', type: 'select', discoverOptions: { kind: 'x', dependsOn: [] } },
          { key: 'link', type: 'instance-select' },
          { type: 'separator' },
        ],
      },
    ],
  },
}

describe('target form', () => {
  it('flattens groups, maps slider to number and drops discovery, instance links and chrome', () => {
    expect(parseConfigSchema(kind.configSchema).map((f) => [f.key, f.type])).toEqual([
      ['topic', 'text'],
      ['token', 'password'],
      ['priority', 'select'],
      ['retries', 'number'],
      ['silent', 'boolean'],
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
