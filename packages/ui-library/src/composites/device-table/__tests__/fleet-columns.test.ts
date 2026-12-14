import { describe, it, expect } from 'vitest'
import {
  DEVICE_COLUMNS,
  columnsForContext,
  COLUMN_PRIORITY,
  COLUMN_BREAKPOINT_CLASS,
} from '../fleet-columns'

describe('columnsForContext', () => {
  it('devices context shows name + icon + type + integration instance + manufacturer + previewActions', () => {
    const cols = columnsForContext('devices')
    expect(cols).toEqual(['name', 'icon', 'type', 'integration', 'manufacturer', 'previewActions'])
  })

  it('has no Functions (features) column in any context', () => {
    expect(DEVICE_COLUMNS).not.toContain('features')
    expect(columnsForContext('devices')).not.toContain('features')
    expect(columnsForContext('integration-detail')).not.toContain('features')
  })

  it('integration-detail hides icon + type + instance but keeps manufacturer', () => {
    expect(columnsForContext('integration-detail')).toEqual([
      'name',
      'manufacturer',
      'previewActions',
    ])
  })

  it('manufacturer is enabled in BOTH device-table contexts (all 3 target screens)', () => {
    expect(columnsForContext('devices')).toContain('manufacturer')
    expect(columnsForContext('integration-detail')).toContain('manufacturer')
  })

  it('every catalog id has a responsive priority', () => {
    for (const id of DEVICE_COLUMNS) {
      expect(COLUMN_PRIORITY[id]).toBeTypeOf('number')
    }
  })

  it('name always has priority 0 (sticky, never dropped)', () => {
    expect(COLUMN_PRIORITY.name).toBe(0)
  })

  it('manufacturer is wide-screen-only: highest priority number + xl breakpoint', () => {
    // Drops FIRST as width shrinks (highest priority number among all columns).
    for (const id of DEVICE_COLUMNS) {
      if (id === 'manufacturer') continue
      expect(COLUMN_PRIORITY.manufacturer).toBeGreaterThan(COLUMN_PRIORITY[id])
    }
    expect(COLUMN_BREAKPOINT_CLASS.manufacturer).toBe('hidden xl:table-cell')
  })
})

describe('COLUMN_PRIORITY convention (lower number = kept longer)', () => {
  it('previewActions outranks every optional column', () => {
    expect(COLUMN_PRIORITY.previewActions).toBeLessThan(COLUMN_PRIORITY.type)
    expect(COLUMN_PRIORITY.previewActions).toBeLessThan(COLUMN_PRIORITY.integration)
  })

  it('optional columns drop manufacturer → integration → type', () => {
    expect(COLUMN_PRIORITY.manufacturer).toBeGreaterThan(COLUMN_PRIORITY.integration)
    expect(COLUMN_PRIORITY.integration).toBeGreaterThan(COLUMN_PRIORITY.type)
  })
})

describe('COLUMN_BREAKPOINT_CLASS (priority-derived, single th/td source)', () => {
  it('name + previewActions carry no hide class (always visible)', () => {
    expect(COLUMN_BREAKPOINT_CLASS.name).toBe('')
    expect(COLUMN_BREAKPOINT_CLASS.previewActions).toBe('')
  })

  it('icon has no standalone cell breakpoint (rendered inside the name cell)', () => {
    expect(COLUMN_BREAKPOINT_CLASS.icon).toBe('')
  })

  it('type survives to a narrower width than the instance and the hardware (lg vs xl)', () => {
    expect(COLUMN_BREAKPOINT_CLASS.type).toBe('hidden lg:table-cell')
    expect(COLUMN_BREAKPOINT_CLASS.integration).toBe('hidden xl:table-cell')
  })
})
