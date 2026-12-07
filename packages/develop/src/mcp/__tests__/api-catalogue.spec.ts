import { describe, expect, it } from 'vitest'
import {
  catalogueDescriptionGaps,
  catalogueIndex,
  describeCapability,
  describeMethod,
  parseApiCatalogue,
  searchCatalogue,
} from '../api-catalogue.js'

const RAW = {
  catalogueVersion: 1,
  detail: 'inputs',
  capabilities: [
    {
      name: 'notification-rules',
      router: 'notificationRules',
      scope: 'system',
      mode: 'singleton',
      internal: false,
      methodCount: 2,
    },
    {
      name: 'nodes',
      router: 'nodes',
      scope: 'system',
      mode: 'singleton',
      internal: false,
      methodCount: 1,
    },
  ],
  methods: [
    {
      path: 'notificationRules.listRules',
      kind: 'query',
      auth: 'admin',
      capability: 'notification-rules',
      description: 'Every notification rule the operator saved.',
      input: null,
    },
    {
      path: 'notificationRules.saveRule',
      kind: 'mutation',
      auth: 'admin',
      capability: 'notification-rules',
      description: null,
      input: { type: 'object', properties: { name: { type: 'string' } } },
    },
    {
      path: 'nodes.topology',
      kind: 'query',
      auth: 'admin',
      capability: 'nodes',
      description: 'The cluster: every node with its role and state.',
      input: null,
    },
  ],
}

describe('parseApiCatalogue', () => {
  it('reads a catalogue and refuses a document that is not one', () => {
    expect(parseApiCatalogue(RAW).methods).toHaveLength(3)
    expect(() => parseApiCatalogue({ catalogueVersion: 2 })).toThrow()
    expect(() => parseApiCatalogue({ ...RAW, methods: [{ path: 'x' }] })).toThrow()
  })
})

describe('catalogueIndex', () => {
  it('is the index the gates read: path, kind, auth and capability', () => {
    const index = catalogueIndex(parseApiCatalogue(RAW))
    expect(index.get('nodes.topology')).toMatchObject({
      path: 'nodes.topology',
      kind: 'query',
      auth: 'admin',
      capability: 'nodes',
    })
    expect(index.get('nodes.nope')).toBeUndefined()
  })
})

describe('searchCatalogue', () => {
  const catalogue = parseApiCatalogue(RAW)

  it('ranks by words in the path, the capability and the description', () => {
    const hits = searchCatalogue(catalogue, 'notification rule', 5)
    expect(hits.map((h) => h.path)).toEqual([
      'notificationRules.listRules',
      'notificationRules.saveRule',
    ])
  })

  it('finds a method by what its description says', () => {
    expect(searchCatalogue(catalogue, 'cluster role', 5)[0]?.path).toBe('nodes.topology')
  })

  it('answers nothing for a query that matches nothing, and honours the limit', () => {
    expect(searchCatalogue(catalogue, 'zzz', 5)).toEqual([])
    expect(searchCatalogue(catalogue, 'notification', 1)).toHaveLength(1)
  })
})

describe('describeMethod / describeCapability', () => {
  const catalogue = parseApiCatalogue(RAW)

  it('returns the method with its tier, kind, schema and owning capability', () => {
    expect(describeMethod(catalogue, 'notificationRules.saveRule')).toMatchObject({
      auth: 'admin',
      kind: 'mutation',
      capability: 'notification-rules',
      input: { type: 'object' },
    })
    expect(describeMethod(catalogue, 'nope.x')).toBeNull()
  })

  it('lists a capability with its methods and null for an unknown one', () => {
    const described = describeCapability(catalogue, 'notification-rules')
    expect(described?.capability.router).toBe('notificationRules')
    expect(described?.methods.map((m) => m.path)).toEqual([
      'notificationRules.listRules',
      'notificationRules.saveRule',
    ])
    expect(describeCapability(catalogue, 'nope')).toBeNull()
  })
})

describe('catalogueDescriptionGaps', () => {
  it('lists the methods whose description is empty or missing', () => {
    expect(catalogueDescriptionGaps(parseApiCatalogue(RAW))).toEqual(['notificationRules.saveRule'])
  })
})
