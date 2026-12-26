/**
 * Everything that makes a siren sound asks first, and the model says so (planning#1422): a surface
 * reads the question from the action, whatever way the siren is driven. What silences it never asks.
 */
import { describe, expect, it } from 'vitest'
import { DeviceRole, DeviceType } from '../../device-type.js'
import type { HeroModelInput } from '../build-hero-model.js'
import { actionsOf, buildWire, NOW, rowOf } from './hero-test-kit.js'

const sirenOptions = {
  allowedSeconds: [10, 30],
  rangeSeconds: null,
  defaultSeconds: 10,
  allowedPlays: null,
  rangePlays: null,
  defaultPlays: null,
  unit: 'seconds' as const,
  secondsPerPlay: null,
  source: 'camera' as const,
  fetchedAt: 1,
}
const built = (
  type: string,
  role: string | null,
  activeUntil: number | null = null,
  extra: Partial<HeroModelInput> = {},
) =>
  buildWire({
    device: { id: 7, type, role, name: 'Dev', online: true },
    caps: ['switch', 'timed-run'],
    features: [],
    slices: {
      switch: { on: activeUntil !== null, lastChangedAt: 5 },
      'timed-run': {
        activeUntil,
        requestedBy: null,
        quickRun: { duration: 5, unit: 'min' },
        lastFetchedAt: 1,
      },
    },
    now: NOW,
    remoteCommands: null,
    access: { canActuate: true },
    ...extra,
  })
const confirmsOf = (type: string, role: string | null) => {
  const idle = built(type, role)
  const running = built(type, role, NOW + 60_000)
  const actions = [
    idle.ownPower?.turnOn,
    idle.ownPower?.turnOff,
    ...actionsOf(rowOf(idle, 'run-for').controls),
    ...actionsOf(rowOf(running, 'run-for').controls),
  ]
  return Object.fromEntries(actions.flatMap((a) => (a ? [[a.id, a.confirm]] : [])))
}

describe('a siren asks before it sounds', () => {
  it.each([
    ['by its type, with no role', DeviceType.Siren, null],
    ['by its role, on a relay', DeviceType.Switch, DeviceRole.Siren],
  ])('%s: on, run and restart ask; off and stop never do', (_name, type, role) => {
    expect(confirmsOf(type, role)).toEqual({
      'own-power.on': 'press',
      'own-power.off': null,
      'timed-run.run': 'press',
      'timed-run.cancel': null,
      'timed-run.restart': 'press',
    })
  })
  it('an ordinary switch asks nothing', () => {
    expect(new Set(Object.values(confirmsOf(DeviceType.Switch, null)))).toEqual(new Set([null]))
  })
})

describe('a siren offers only what its provider implements', () => {
  const siren = (implementedMethods: Record<string, readonly string[]>, caps: readonly string[]) =>
    built(DeviceType.Siren, null, null, {
      caps,
      implementedMethods,
      page: { sirenOptions },
    }).page?.siren

  it('no trigger and no stop, and no switch to fall back to: neither is offered', () => {
    expect(siren({ siren: ['getOptions'] }, ['siren'])).toMatchObject({
      sound: null,
      stop: null,
      amounts: [],
    })
  })
  it('a missing method falls back to the switch, as on the web card', () => {
    const both = siren({ siren: ['trigger'], switch: ['setState'] }, ['siren', 'switch'])
    expect(both?.sound?.call).toMatchObject({ cap: 'siren', method: 'trigger' })
    expect(both?.stop?.call).toMatchObject({ cap: 'switch', args: { on: false } })
    expect(both?.amounts).toHaveLength(1)
    const stops = siren({ siren: ['stop'], switch: ['setState'] }, ['siren', 'switch'])
    expect(stops?.sound).toMatchObject({ confirm: 'press', call: { args: { on: true } } })
    // The switch takes no duration.
    expect(stops?.amounts).toEqual([])
  })
})
