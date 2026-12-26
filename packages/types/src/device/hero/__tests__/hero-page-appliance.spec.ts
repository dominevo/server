/** What the page of a dishwasher, a washer or a dryer is told beyond its rows (planning#1422). */
import { describe, expect, it } from 'vitest'
import type { DishwasherStatus } from '../../../capabilities/dishwasher.cap.js'
import { DeviceType } from '../../device-type.js'
import type { HeroModelInput } from '../build-hero-model.js'
import { buildWire, NOW } from './hero-test-kit.js'

const ECO = 'Dishcare.Dishwasher.Program.Eco50'
const AUTO = 'Dishcare.Dishwasher.Program.Auto2'
const STATUS: DishwasherStatus = {
  availability: 'available',
  state: 'idle',
  operationState: 'Ready',
  program: null,
  selectedProgram: ECO,
  availablePrograms: [ECO, AUTO],
  remaining: null,
  delayedStart: null,
  progress: null,
  doorOpen: false,
  doorLocked: null,
  remoteStartAllowed: true,
  remoteControlActive: true,
  localControlActive: null,
  powerOn: true,
  powerState: 'On',
  filterCleaningDue: null,
  machineCareDue: null,
  machineCareRemainingRuns: null,
  halfLoad: null,
  hygienePlus: null,
  extraDry: null,
  intensiveZone: null,
  varioSpeedPlus: null,
  childLock: null,
  activeEvents: [],
  errorCode: null,
  errorLabel: null,
  lastFetchedAt: 1,
}
const ALL = ['start', 'pause', 'resume', 'stop', 'setProgram', 'setPower', 'getOptions']
const dish = (status: Partial<DishwasherStatus> | null, more: Partial<HeroModelInput> = {}) =>
  buildWire({
    device: { id: 7, type: DeviceType.Dishwasher, role: null, name: 'Dev', online: true },
    caps: ['dishwasher'],
    features: [],
    slices: status === null ? {} : { dishwasher: { ...STATUS, ...status } },
    now: NOW,
    remoteCommands: 0,
    implementedMethods: { dishwasher: ALL },
    access: { canActuate: true },
    ...more,
  })
const part = (status: Partial<DishwasherStatus> | null, more?: Partial<HeroModelInput>) =>
  dish(status, more).page?.appliance
const ids = (status: Partial<DishwasherStatus> | null, more?: Partial<HeroModelInput>) =>
  part(status, more)?.commands.map((c) => c.id)

describe('the page part of a dishwasher', () => {
  it('names the phase in the words of the web card, and unknown is never stopped', () => {
    const title = (status: Partial<DishwasherStatus> | null) => part(status)?.title.en
    expect(title({})).toBe('Stopped')
    expect(title({ state: 'running' })).toBe('Washing')
    expect(title({ state: 'paused' })).toBe('Paused')
    expect(title({ state: 'finished' })).toBe('Finished')
    expect(title({ powerOn: false })).toBe('Off')
    expect(title({ state: 'error' })).toBe('Error')
    expect(title({ state: 'error', errorLabel: 'Water drain blocked' })).toBe('Water drain blocked')
    expect(part({ state: 'unavailable' })?.phase).toBe('unknown')
    expect(part(null)?.phase).toBe('unknown')
  })

  it('offers what the phase takes', () => {
    expect(ids({})).toEqual(['cycle.start'])
    expect(ids({ state: 'finished' })).toEqual(['cycle.start'])
    expect(ids({ state: 'running' })).toEqual(['cycle.pause', 'cycle.stop'])
    expect(ids({ state: 'paused' })).toEqual(['cycle.resume', 'cycle.stop'])
    // Not known: every command, none of them the main one.
    expect(ids(null)).toEqual(['cycle.start', 'cycle.resume', 'cycle.pause', 'cycle.stop'])
    expect(part(null)?.commands.every((c) => c.emphasis === 'normal')).toBe(true)
  })

  it('ending a cycle asks first', () => {
    for (const status of [{ state: 'running' as const }, { state: 'paused' as const }, null])
      expect(part(status)?.commands.find((c) => c.id === 'cycle.stop')?.confirm).toBe('press')
    expect(part({ state: 'running' })?.power?.turnOff.confirm).toBe('off-while-running')
    expect(part({ state: 'paused' })?.power?.turnOff.confirm).toBe('off-while-running')
    expect(part({})?.power?.turnOff.confirm).toBeNull()
  })

  it('offers no command the provider does not implement', () => {
    const only = { implementedMethods: { dishwasher: ['pause'] } }
    expect(ids({}, only)).toEqual([])
    expect(ids({ state: 'running' }, only)).toEqual(['cycle.pause'])
    expect(part({}, only)).toMatchObject({ power: null, program: { call: null } })
  })

  it('says why the machine refuses a start', () => {
    expect(part({})?.startBlocked).toBeNull()
    expect(part({ doorOpen: true })?.startBlocked).toMatchObject({ en: 'Door open' })
    expect(part({ remoteStartAllowed: false })?.startBlocked).toMatchObject({
      en: 'Remote start is not enabled on the machine',
    })
    // Not reported is no refusal.
    expect(part({ doorOpen: null, remoteStartAllowed: null })?.startBlocked).toBeNull()
  })

  it('lists the programmes by name, and takes another only while no cycle runs', () => {
    const page = { dishwasherPrograms: [{ key: AUTO, name: 'Auto 45-65' }] }
    expect(part({}, { page })?.program).toMatchObject({
      selected: ECO,
      options: [
        { id: ECO, label: 'Eco 50°' },
        { id: AUTO, label: 'Auto 45-65' },
      ],
      call: { cap: 'dishwasher', method: 'setProgram' },
      valueArg: 'program',
    })
    expect(part({ state: 'finished' })?.program?.call).not.toBeNull()
    expect(part({ state: 'running' })?.program?.call).toBeNull()
    expect(part({ availablePrograms: [ECO] })?.program?.call).toBeNull()
    expect(part({ availablePrograms: [], selectedProgram: null })?.program).toBeNull()
  })

  it('offers both power commands when nothing was read, and none when the power alone is not known', () => {
    expect(part(null)?.power).toMatchObject({ on: null })
    expect(part({ powerOn: null })?.power).toBeNull()
    expect(part({ powerOn: false })?.power).toMatchObject({ on: false })
  })

  it('says a delayed start', () => {
    expect(part({ delayedStart: 5400 })?.startsIn).toMatchObject({ en: 'Starts in 1 h 30' })
    expect(part({})?.startsIn).toBeNull()
  })

  it('a person who may not command gets the values only', () => {
    expect(dish({}, { access: { canActuate: false } }).gated).toContain('page.appliance')
  })
})

describe('the page part of a washer and a dryer', () => {
  const plugged = (
    type: DeviceType,
    running: boolean | null | undefined,
    on: boolean | null | undefined,
    phase: string | null = null,
  ) =>
    buildWire({
      device: { id: 8, type, role: null, name: 'Dev', online: true },
      caps: ['running-state', ...(on === undefined ? [] : ['switch'])],
      features: [],
      slices: {
        ...(running === undefined
          ? {}
          : {
              'running-state': {
                running,
                since: running === null ? null : NOW - 60_000,
                source: 'native',
                phase,
                lastFetchedAt: NOW,
              },
            }),
        ...(on == null ? {} : { switch: { on, lastChangedAt: NOW - 90_000 } }),
      },
      now: NOW,
      remoteCommands: 0,
      access: { canActuate: true },
    }).page?.appliance

  it('reads the cycle and the power that feeds it', () => {
    expect(plugged(DeviceType.Washer, true, true)).toMatchObject({
      phase: 'run',
      title: { en: 'Washing' },
      since: NOW - 60_000,
      commands: [],
      program: null,
    })
    expect(plugged(DeviceType.Dryer, true, true)?.title.en).toBe('Drying')
    expect(plugged(DeviceType.Washer, true, true, 'Rinse')?.title.en).toBe('Rinse')
    expect(plugged(DeviceType.Washer, false, true)?.phase).toBe('done')
    expect(plugged(DeviceType.Washer, false, undefined)?.phase).toBe('idle')
    expect(plugged(DeviceType.Washer, true, false)).toMatchObject({
      phase: 'off',
      since: NOW - 90_000,
    })
  })

  it('unknown is never stopped, and has no age', () => {
    expect(plugged(DeviceType.Washer, null, true)).toMatchObject({ phase: 'unknown' })
    expect(plugged(DeviceType.Washer, undefined, undefined)).toMatchObject({
      phase: 'unknown',
      since: null,
    })
  })
})
