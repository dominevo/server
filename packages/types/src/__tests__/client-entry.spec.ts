/**
 * `@dominevo/types/client` (D721) re-exports values the viewer reads at
 * runtime. A name that stopped existing in the barrel would be `undefined`
 * in the viewer, not a build error there — so every name must resolve here.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { deviceManagerCapability } from '../capabilities/device-manager.cap.js'
import * as client from '../client.js'

describe('the client entry', () => {
  it('re-exports only defined runtime values', () => {
    const names = Object.keys(client)
    expect(names.length).toBeGreaterThan(20)
    const undefinedNames = names.filter(
      (name) => (client as Record<string, unknown>)[name] === undefined,
    )
    expect(undefinedNames).toEqual([])
  })

  it('carries what @dominevo/sdk imports at runtime', () => {
    expect(typeof client.SystemMirror).toBe('function')
    expect(typeof client.createSystemProxy).toBe('function')
  })

  it('carries what a grid preset editor checks before saving', () => {
    expect(typeof client.gridPresetViolation).toBe('function')
    expect(client.GRID_PRESET_REFUSALS.length).toBeGreaterThan(0)
    expect(client.GRID_PRESET_NAME_MAX).toBeGreaterThan(client.GRID_PRESET_LABEL_MAX)
    expect(client.GridPresetIdSchema.safeParse('not-an-id').success).toBe(false)
    expect(client.GridPresetInputSchema.safeParse({}).success).toBe(false)
  })

  it('carries the AI schema subset the shell validates an on-device answer with (planning#1520)', () => {
    const schema = client.AiSchema.parse({
      type: 'object',
      properties: { score: { type: 'integer', minimum: 0, maximum: 10 } },
    })
    expect(client.validateAgainstAiSchema({ score: 7 }, schema).ok).toBe(true)
    expect(client.validateAgainstAiSchema({ score: 85 }, schema).ok).toBe(false)
    expect(client.toJsonSchema(schema)).toMatchObject({ type: 'object', required: ['score'] })
  })

  it('that subset is one browser-safe module: its only import is zod', () => {
    const source = readFileSync(
      fileURLToPath(new URL('../capabilities/ai-assist-schema.ts', import.meta.url)),
      'utf8',
    )
    const specifiers = [
      ...source.matchAll(/^\s*(?:import|export)\b[^'"]*from\s+['"]([^'"]+)['"]/gm),
    ].map((match) => match[1])
    expect(specifiers).toEqual(['zod'])
    expect(source).not.toMatch(/\brequire\(|\bimport\(|\bprocess\.|\bBuffer\b/)
  })
})

describe('the answers a phone app parses without the capability (planning#1696)', () => {
  it('the device list is the schema `deviceManager.listAll` answers with', () => {
    expect(client.DeviceInfoListSchema).toBe(deviceManagerCapability.methods.listAll.output)
  })

  it('that schema is built without any capability', () => {
    const source = readFileSync(
      fileURLToPath(new URL('../capabilities/schemas/device-info.ts', import.meta.url)),
      'utf8',
    )
    expect(source).not.toMatch(/from ['"][^'"]*\.cap(\.js)?['"]/)
  })
})
