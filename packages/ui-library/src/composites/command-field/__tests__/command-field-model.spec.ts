import { describe, expect, it } from 'vitest'
import {
  canLeaveCommandColumn,
  commandFieldColumnIds,
  initialCommandStep,
} from '../command-field-model'

describe('command field columns', () => {
  it('reads device, command, value by device; command, device, value by command', () => {
    expect(commandFieldColumnIds('device-first')).toEqual(['device', 'command', 'value'])
    expect(commandFieldColumnIds('command-first')).toEqual(['command', 'device', 'value'])
  })

  it('a step is left only once its own choice is made', () => {
    expect(canLeaveCommandColumn('device', { hasTarget: false, hasCommand: true })).toBe(false)
    expect(canLeaveCommandColumn('device', { hasTarget: true, hasCommand: false })).toBe(true)
    expect(canLeaveCommandColumn('command', { hasTarget: true, hasCommand: false })).toBe(false)
    expect(canLeaveCommandColumn('command', { hasTarget: false, hasCommand: true })).toBe(true)
    expect(canLeaveCommandColumn('value', { hasTarget: false, hasCommand: false })).toBe(true)
  })

  it('a narrow layout opens on the value step only when both are picked', () => {
    expect(initialCommandStep({ hasTarget: true, hasCommand: true })).toBe(2)
    expect(initialCommandStep({ hasTarget: true, hasCommand: false })).toBe(0)
  })
})
