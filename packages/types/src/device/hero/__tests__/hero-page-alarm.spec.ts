/** What the page of an alarm panel is told beyond its row (planning#1422). */
import { describe, expect, it } from 'vitest'
import type { AlarmPanelStatus } from '../../../capabilities/alarm-panel.cap.js'
import { DeviceType } from '../../device-type.js'
import type { HeroModelInput } from '../build-hero-model.js'
import { buildWire, NOW } from './hero-test-kit.js'

const STATUS: AlarmPanelStatus = {
  state: 'disarmed',
  targetMode: null,
  availableModes: ['home', 'away'],
  codeRequired: false,
  lastChangedAt: NOW - 90_000,
}
const build = (status: Partial<AlarmPanelStatus> | null, more: Partial<HeroModelInput> = {}) =>
  buildWire({
    device: { id: 7, type: DeviceType.AlarmPanel, role: null, name: 'Dev', online: true },
    caps: ['alarm-panel'],
    features: [],
    slices: status === null ? {} : { 'alarm-panel': { ...STATUS, ...status } },
    now: NOW,
    remoteCommands: 0,
    access: { canActuate: true },
    ...more,
  })
const part = (...args: Parameters<typeof build>) => build(...args).page?.alarm
const ids = (alarm: ReturnType<typeof part>) => alarm?.modes.map((mode) => mode.action.id)
const current = (alarm: ReturnType<typeof part>) =>
  alarm?.modes.filter((mode) => mode.current).map((mode) => mode.action.id)

describe('the page part of an alarm panel', () => {
  it('offers Disarmed and every mode it declares, the current one marked', () => {
    const alarm = part({})
    expect(alarm).toMatchObject({ activity: 'disarmed', since: NOW - 90_000, codeRequired: false })
    expect(ids(alarm)).toEqual(['alarm.disarm', 'alarm.arm.home', 'alarm.arm.away'])
    expect(current(alarm)).toEqual(['alarm.disarm'])
    expect(current(part({ state: 'armed_away' }))).toEqual(['alarm.arm.away'])
    expect(current(part({ state: 'arming', targetMode: 'home' }))).toEqual(['alarm.arm.home'])
  })

  it('a panel that has not reported is not disarmed, and is asked for a code', () => {
    const alarm = part(null)
    expect(alarm).toMatchObject({ activity: 'unknown', since: null, codeRequired: null })
    expect(current(alarm)).toEqual([])
    expect(ids(alarm)).toEqual([
      'alarm.disarm',
      'alarm.arm.home',
      'alarm.arm.away',
      'alarm.arm.night',
    ])
  })

  it('a code that is needed, or may be, keeps the modes and says so', () => {
    expect(part({ codeRequired: true })).toMatchObject({ codeRequired: true })
    expect(part({ codeRequired: null })?.codeRequired).toBeNull()
    expect(ids(part({ codeRequired: true }))).toHaveLength(3)
  })

  it('leaves out what its provider does not implement', () => {
    expect(ids(part({}, { implementedMethods: { 'alarm-panel': ['disarm'] } }))).toEqual([
      'alarm.disarm',
    ])
    expect(ids(part({}, { implementedMethods: { 'alarm-panel': ['arm'] } }))).toEqual([
      'alarm.arm.home',
      'alarm.arm.away',
    ])
  })

  it('a person who may only look gets the state, and the part is gated', () => {
    expect(build({}, { access: { canActuate: false } }).gated).toContain('page.alarm')
  })
})
