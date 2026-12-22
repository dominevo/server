/**
 * The exporter tools an assistant sees (planning#1455): listing, and a create with a preview. The
 * free-form `integrationInstances.createInstance` carries no tool, and a value is a plain scalar.
 */
import { describe, expect, it } from 'vitest'
import { summarizeConfigFields } from '../../interfaces/config-ui-secrets.js'
import { integrationInstancesCapability } from '../integration-instances.cap.js'
import { CreateExportInstanceInputSchema, integrationsCapability } from '../integrations.cap.js'

describe('exporter tools', () => {
  it('declares the list and the previewed create, and leaves the generic create alone', () => {
    expect(integrationsCapability.methods.listExportInstanceKinds.mcp).toMatchObject({
      tool: 'configure_list_exporters',
      effect: 'read',
    })
    expect(integrationsCapability.methods.createExportInstance.mcp).toMatchObject({
      tool: 'configure_create_exporter',
      effect: 'write',
      preview: { method: 'previewExportInstance' },
    })
    expect(
      (integrationInstancesCapability.methods.createInstance as { mcp?: unknown }).mcp,
    ).toBeUndefined()
  })

  it('accepts a plain value and refuses a nested one, which could hide a credential', () => {
    const base = { addonId: 'export-alexa', name: 'Kitchen' }
    expect(
      CreateExportInstanceInputSchema.safeParse({ ...base, values: { port: 8080 } }).success,
    ).toBe(true)
    expect(
      CreateExportInstanceInputSchema.safeParse({ ...base, values: { auth: { password: 'x' } } })
        .success,
    ).toBe(false)
  })
})

describe('summarizeConfigFields', () => {
  it('flattens groups and flags a password, a secret textarea and an array holding a secret', () => {
    const fields = summarizeConfigFields({
      sections: [
        {
          fields: [
            { type: 'text', key: 'host', label: 'Host', required: true },
            { type: 'group', fields: [{ type: 'password', key: 'token', label: 'Token' }] },
            { type: 'textarea', key: 'pem', secret: true },
            {
              type: 'editable-array',
              key: 'boards',
              itemFields: [{ type: 'password', key: 'k' }],
            },
          ],
        },
      ],
    })
    expect(fields.map((f) => [f.key, f.secret, f.required])).toEqual([
      ['host', false, true],
      ['token', true, false],
      ['pem', true, false],
      ['boards', true, false],
    ])
  })
})
