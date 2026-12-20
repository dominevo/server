/**
 * `deviceManager.setName` validates its input once, on the method (planning#1392):
 * every caller (admin UI, viewer, MCP) gets the same refusal of a blank rename.
 *
 * Disarm check (run): `z.string()` without `.trim().min(1)` → the blank and
 * whitespace cases are accepted and these specs fail.
 */
import { describe, expect, it } from 'vitest'
import { deviceManagerCapability } from '../device-manager.cap.js'

const input = deviceManagerCapability.methods.setName.input

describe('deviceManager.setName input', () => {
  it('trims the name', () => {
    expect(input.parse({ deviceId: 1, name: '  Porch  ' }).name).toBe('Porch')
  })

  it.each(['', '   '])('refuses a blank name (%j)', (name) => {
    expect(input.safeParse({ deviceId: 1, name }).success).toBe(false)
  })

  it('declares the rename tool with its preview and the field it withholds', () => {
    expect(deviceManagerCapability.methods.setName.mcp).toMatchObject({
      tool: 'configure_rename_device',
      preview: { method: 'getDevice' },
      omit: ['stampUserNamed'],
    })
  })
})
