import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  buildCatalogue,
  serialiseCatalogue,
  type CatalogueCapSource,
} from '../lib/api-catalogue-build.js'

const cap: CatalogueCapSource = {
  capName: 'pipeline-orchestrator',
  camelName: 'pipelineOrchestrator',
  scope: 'system',
  mode: 'singleton',
  kind: undefined,
  providerKind: undefined,
  deviceTypes: [],
  internal: false,
  methods: [
    {
      name: 'setThreshold',
      kind: 'mutation',
      auth: 'admin',
      input: z.object({ deviceId: z.number(), threshold: z.number().min(0).max(1) }),
      output: z.object({ ok: z.boolean() }),
      injected: false,
    },
    {
      name: 'getStatus',
      kind: 'query',
      auth: 'protected',
      input: undefined,
      output: z.object({ running: z.boolean() }),
      injected: true,
    },
  ],
}

describe('buildCatalogue', () => {
  it('carries tier, kind, owning capability, the description and the input JSON Schema', () => {
    const built = buildCatalogue([cap], { 'pipelineOrchestrator.setThreshold': 'Set it.' }, 'full')
    const set = built.methods.find((m) => m['path'] === 'pipelineOrchestrator.setThreshold')
    expect(set).toMatchObject({
      kind: 'mutation',
      auth: 'admin',
      capability: 'pipeline-orchestrator',
      description: 'Set it.',
    })
    expect(JSON.stringify(set?.['input'])).toContain('"threshold"')
    expect(JSON.stringify(set?.['output'])).toContain('"ok"')
  })

  it('reports a method without a description as null, and without an input as null', () => {
    const built = buildCatalogue([cap], {}, 'full')
    const status = built.methods.find((m) => m['path'] === 'pipelineOrchestrator.getStatus')
    expect(status).toMatchObject({ description: null, input: null })
  })

  it('leaves the output schemas out of an inputs-only catalogue', () => {
    const built = buildCatalogue([cap], {}, 'inputs')
    expect(built.detail).toBe('inputs')
    expect(built.methods.every((m) => !('output' in m))).toBe(true)
  })

  it('serialises one method per line and parses back as JSON', () => {
    const text = serialiseCatalogue(buildCatalogue([cap], {}, 'inputs'))
    expect(text.split('\n').filter((l) => l.includes('"path"'))).toHaveLength(2)
    expect(JSON.parse(text)).toMatchObject({ catalogueVersion: 1, detail: 'inputs' })
  })
})
