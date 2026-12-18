import { type MediaCommandMap } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { MediaRoleResolver } from '../media-roles.js'
import { recordingLogger } from './fixtures.js'
import { commandMap, resolverOver } from './media-fixtures.js'

const TV = 12
const binding = {
  action: { kind: 'cap' as const, deviceId: 3, cap: 'ir-transmitter', method: 'send' },
}

function resolver(
  commands: Partial<MediaCommandMap>,
  device: { native?: readonly string[] | null; features?: readonly string[] } = {},
) {
  const log = recordingLogger()
  return resolverOver(
    {
      commands: () => commandMap(commands),
      hasNative: device.native !== null && device.native !== undefined,
      nativeKeys: device.native ?? [],
      features: new Set(device.features ?? []),
    },
    log.logger,
  )
}

describe('resolveMediaRole: override, native key, own method, absent — in that order', () => {
  it('an override beats a native key of the same name, and an own method', async () => {
    const r = resolver({ roles: { play: binding } }, { native: ['play'] })
    expect(await r.resolveMediaRole(TV, 'play')).toEqual({ resolution: 'override', binding })
  })

  it('a native key beats an own method of the same name', async () => {
    const r = resolver({}, { native: ['pause'] })
    expect(await r.resolveMediaRole(TV, 'pause')).toEqual({ resolution: 'native' })
  })

  it('an own method answers when nothing above does', async () => {
    const r = resolver({}, { native: [], features: ['media-player-next'] })
    expect(await r.resolveMediaRole(TV, 'play')).toEqual({ resolution: 'own-method' })
    expect(await r.resolveMediaRole(TV, 'next')).toEqual({ resolution: 'own-method' })
  })

  it('a role no source offers is absent; a device no driver reads has no native and no own', async () => {
    const driven = resolver({}, { native: ['home'], features: [] })
    expect(await driven.resolveMediaRole(TV, 'guide')).toEqual({ resolution: 'absent' })
    const remoteOnly = resolver({ roles: { up: binding } }, { native: null })
    expect(await remoteOnly.resolveMediaRole(TV, 'play')).toEqual({ resolution: 'absent' })
    expect((await remoteOnly.view(TV)).keys()).toEqual(['up'])
  })

  it('a native read that fails offers nothing from that source, and says so with the device', async () => {
    const log = recordingLogger()
    const failing = new MediaRoleResolver({
      commands: { read: async () => commandMap() },
      hasNative: () => true,
      nativeKeys: async () => {
        throw new Error('driver offline')
      },
      features: async () => new Set<string>(),
      logger: log.logger,
    })
    expect(await failing.resolveMediaRole(TV, 'home')).toEqual({ resolution: 'absent' })
    expect(log.lines.some((l) => l.level === 'warn' && l.extras?.tags?.deviceId === TV)).toBe(true)
  })
})

describe('the power style a view decides', () => {
  const power = { power: binding }
  const pair = { power_on: binding, power_off: binding }

  it('auto: the discrete pair when both resolve, else the toggle, else none', async () => {
    expect((await resolver({ roles: { ...power, ...pair } }).view(TV)).power()).toBe('discrete')
    expect((await resolver({ roles: power }).view(TV)).power()).toBe('toggle')
    expect((await resolver({ roles: { power_on: binding } }).view(TV)).power()).toBe('none')
  })

  it('the setting forces the style', async () => {
    const both = { ...power, ...pair }
    expect((await resolver({ roles: both, power: 'toggle' }).view(TV)).power()).toBe('toggle')
    expect((await resolver({ roles: power, power: 'discrete' }).view(TV)).power()).toBe('none')
  })

  it('a toggle makes power_on and power_off reachable; a lone half does not', async () => {
    const toggle = await resolver({ roles: power }).view(TV)
    expect(toggle.reachable('power_on')).toBe(true)
    expect(toggle.reaches('power_on')).toBe(false)
    const half = await resolver({ roles: { power_on: binding } }).view(TV)
    expect(half.reachable('power_off')).toBe(false)
  })
})

describe('describe: every role with how it resolves', () => {
  it('names the resolution per role, with the custom button label', async () => {
    const r = resolver(
      {
        roles: { 'custom:netflix': binding, up: binding },
        customButtons: [{ key: 'netflix', name: 'Netflix' }],
      },
      { native: ['home', 'up'] },
    )
    const described = (await r.view(TV)).describe()
    const by = (role: string) => described.roles.find((entry) => entry.role === role)
    expect(by('up')?.resolution).toBe('override')
    expect(by('home')?.resolution).toBe('native')
    expect(by('play')?.resolution).toBe('own-method')
    expect(by('guide')?.resolution).toBe('absent')
    expect(by('custom:netflix')).toMatchObject({ resolution: 'override', label: 'Netflix' })
    expect(described.power).toBe('none')
  })
})
