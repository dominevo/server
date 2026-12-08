import type { HmSysVar } from 'nodehomematic'
import { describe, expect, it } from 'vitest'
import { watchdogRuleOf } from '../homematic-fault-mapping.js'
import {
  enumLabel,
  offerableSysVars,
  pickedSysVars,
  sysVarCatalog,
  sysVarKind,
  sysVarReading,
  sysVarStableSuffix,
} from '../ccu/ccu-system-variables.js'

function variable(seed: Partial<HmSysVar> & Pick<HmSysVar, 'id' | 'name' | 'type'>): HmSysVar {
  return { value: null, writable: false, isInternal: false, ...seed }
}

const presence = variable({
  id: '1001',
  name: 'Presence',
  type: 'LOGIC',
  value: true,
})
const power = variable({
  id: '1002',
  name: 'Grid power',
  type: 'FLOAT',
  value: 412.5,
  unit: 'W',
  min: 0,
  max: 9000,
})
const mode = variable({
  id: '1003',
  name: 'House mode',
  type: 'LIST',
  value: 1,
  valueList: ['Home', 'Away', 'Night'],
})
const note = variable({
  id: '1004',
  name: 'Note',
  type: 'STRING',
  value: 'hello',
})
const alarm = variable({
  id: '1005',
  name: 'Water alarm',
  type: 'ALARM',
  value: true,
})
const hidden = variable({
  id: '1006',
  name: 'svHiddenThing',
  type: 'LOGIC',
  value: true,
  isInternal: true,
})
const all = [presence, power, mode, note, alarm, hidden]

describe('system variable kinds', () => {
  it('maps each CCU type to the reading it becomes', () => {
    expect(sysVarKind(presence)).toBe('binary')
    expect(sysVarKind(power)).toBe('numeric')
    expect(sysVarKind(variable({ id: '9', name: 'n', type: 'INTEGER' }))).toBe('numeric')
    expect(sysVarKind(mode)).toBe('enum')
    expect(sysVarKind(note)).toBe('text')
  })

  it('leaves an ALARM to the fault path and an enum with no value list to nobody', () => {
    expect(sysVarKind(alarm)).toBeNull()
    expect(sysVarKind(variable({ id: '9', name: 'l', type: 'LIST' }))).toBeNull()
  })
})

describe('what is offered and what is picked', () => {
  it('offers only visible, non-alarm variables', () => {
    expect(offerableSysVars(all).map((v) => v.name)).toEqual([
      'Presence',
      'Grid power',
      'House mode',
      'Note',
    ])
    expect(sysVarCatalog(all)).toEqual([
      { value: '1002', label: 'Grid power' },
      { value: '1003', label: 'House mode' },
      { value: '1004', label: 'Note' },
      { value: '1001', label: 'Presence' },
    ])
  })

  it('does not offer a variable a fault rule already consumes (a WatchDog one)', () => {
    const watchdog = variable({
      id: '2001',
      name: 'WatchDog: hb-rf-eth-connection',
      type: 'LOGIC',
      value: false,
    })
    expect(watchdogRuleOf(watchdog.name)).not.toBeNull()
    expect(offerableSysVars([presence, watchdog]).map((v) => v.id)).toEqual(['1001'])
    expect(pickedSysVars([presence, watchdog], ['1001', '2001']).map((v) => v.id)).toEqual(['1001'])
  })

  it('two variables of one name are two entries, picked separately', () => {
    const twin = variable({ id: '3001', name: 'Presence', type: 'LOGIC', value: false })
    expect(sysVarCatalog([presence, twin]).map((o) => o.value)).toEqual(['1001', '3001'])
    expect(pickedSysVars([presence, twin], ['3001']).map((v) => v.id)).toEqual(['3001'])
  })

  it('a pick survives a rename on the CCU: same id, same device suffix', () => {
    const renamed = variable({ id: '1001', name: 'Someone home', type: 'LOGIC', value: true })
    const [kept] = pickedSysVars([renamed], ['1001'])
    expect(kept).toBe(renamed)
    expect(sysVarStableSuffix(kept ?? renamed)).toBe(sysVarStableSuffix(presence))
    expect(pickedSysVars([renamed], ['Presence'])).toEqual([])
  })

  it('an empty pick list yields no device', () => {
    expect(pickedSysVars(all, [])).toEqual([])
  })

  it('a pick is a CCU id; an unknown, internal or alarm pick yields nothing', () => {
    expect(pickedSysVars(all, ['1001', '1002']).map((v) => v.id)).toEqual(['1001', '1002'])
    expect(pickedSysVars(all, ['9999', '1005', '1006'])).toEqual([])
  })

  it('the device id follows the CCU ise_id, not the name', () => {
    expect(sysVarStableSuffix(presence)).toBe('sysvar-1001')
    expect(sysVarStableSuffix(variable({ id: '1001', name: 'Renamed', type: 'LOGIC' }))).toBe(
      'sysvar-1001',
    )
  })
})

describe('readings', () => {
  it('reads each kind from its value', () => {
    expect(sysVarReading(presence)).toEqual({ kind: 'binary', on: true })
    expect(sysVarReading(power)).toEqual({ kind: 'numeric', value: 412.5 })
    expect(sysVarReading(mode)).toEqual({ kind: 'enum', value: 'Away' })
    expect(sysVarReading(note)).toEqual({ kind: 'text', value: 'hello' })
  })

  it('a value that does not fit its type is no reading', () => {
    expect(sysVarReading({ ...presence, value: 'x' })).toBeNull()
    expect(sysVarReading({ ...power, value: Number.NaN })).toBeNull()
    expect(sysVarReading({ ...note, value: null })).toBeNull()
  })

  it('an enum index outside the list reads as its raw text', () => {
    expect(enumLabel(mode, 7)).toBe('7')
  })
})
