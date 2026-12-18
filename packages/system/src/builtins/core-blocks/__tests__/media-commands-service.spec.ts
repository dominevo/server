import { EMPTY_MEDIA_COMMANDS, type MediaCommandMap } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { MediaCommandsService } from '../media-commands-service.js'
import { recordingLogger } from './fixtures.js'
import { resolverOver } from './media-fixtures.js'

const TV = 12
const binding = {
  action: { kind: 'cap' as const, deviceId: 3, cap: 'ir-transmitter', method: 'send' },
}

function service(options: { mediaPlayer?: boolean; native?: readonly string[] | null } = {}) {
  let stored: MediaCommandMap = EMPTY_MEDIA_COMMANDS
  const changed: number[] = []
  const log = recordingLogger()
  const roles = resolverOver(
    {
      commands: () => stored,
      hasNative: options.native !== null && options.native !== undefined,
      nativeKeys: options.native ?? [],
    },
    log.logger,
  )
  const commands = new MediaCommandsService({
    store: {
      read: async () => stored,
      write: async (_id, next) => {
        stored = next
      },
    },
    roles,
    isMediaPlayer: async () => options.mediaPlayer ?? true,
    onChanged: async (deviceId) => {
      changed.push(deviceId)
    },
  })
  return { commands, changed, stored: () => stored }
}

/** A channel typed through the base digit roles `digit_1` and `digit_2`. */
const hdmi = { kind: 'channel' as const, id: 'ch12', name: 'Channel 12', number: '12' }
/** A source that carries its own binding: it presses no role, whatever resolves. */
const bound = { kind: 'input' as const, id: 'hdmi', name: 'HDMI', binding }

describe('MediaCommandsService', () => {
  it('saves a map, reads it back, and tells the remote it changed', async () => {
    const w = service()
    const next: MediaCommandMap = { ...EMPTY_MEDIA_COMMANDS, roles: { play: binding } }
    expect(await w.commands.setCommands({ deviceId: TV, commands: next })).toEqual({
      status: 'saved',
    })
    expect(await w.commands.getCommands({ deviceId: TV })).toEqual(next)
    expect(w.changed).toEqual([TV])
  })

  it('refuses a device that is not a media player, and writes nothing', async () => {
    const w = service({ mediaPlayer: false })
    expect(
      await w.commands.setCommands({ deviceId: TV, commands: EMPTY_MEDIA_COMMANDS }),
    ).toMatchObject({ status: 'refused', reason: 'not-a-media-player' })
    expect(w.stored()).toBe(EMPTY_MEDIA_COMMANDS)
    expect(w.changed).toEqual([])
  })

  it('refuses a channel whose digit resolves to nothing, naming the role', async () => {
    const w = service()
    const refused = await w.commands.setCommands({
      deviceId: TV,
      commands: { ...EMPTY_MEDIA_COMMANDS, roles: { digit_1: binding }, sources: [hdmi] },
    })
    expect(refused).toMatchObject({ status: 'refused', reason: 'unresolved-step' })
    expect(JSON.stringify(refused)).toContain('digit_2')
    expect(w.changed).toEqual([])
  })

  it('accepts a digit a native key answers, not only an override', async () => {
    const w = service({ native: ['digit_2'] })
    expect(
      await w.commands.setCommands({
        deviceId: TV,
        commands: { ...EMPTY_MEDIA_COMMANDS, roles: { digit_1: binding }, sources: [hdmi] },
      }),
    ).toEqual({ status: 'saved' })
  })

  it('a source with its own binding needs no role to resolve', async () => {
    const w = service()
    expect(
      await w.commands.setCommands({
        deviceId: TV,
        commands: { ...EMPTY_MEDIA_COMMANDS, roles: {}, sources: [bound] },
      }),
    ).toEqual({ status: 'saved' })
  })

  it('describe answers the resolution the resolver sees', async () => {
    const w = service({ native: ['home'] })
    const described = await w.commands.describe({ deviceId: TV })
    expect(described.roles.find((entry) => entry.role === 'home')?.resolution).toBe('native')
  })
})
