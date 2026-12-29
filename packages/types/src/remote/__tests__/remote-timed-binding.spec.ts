import { describe, expect, it } from 'vitest'
import {
  EMPTY_MEDIA_COMMANDS,
  MediaCommandMapSchema,
  readStoredMediaCommands,
} from '../media-commands.js'

const map = (action: object) => ({ ...EMPTY_MEDIA_COMMANDS, roles: { up: { action } } })
const old = {
  kind: 'cap',
  deviceId: 4,
  cap: 'timed-run',
  method: 'runFor',
  args: { duration: 2, unit: 'min' },
  argUnits: { duration: 'min' },
}
const now = {
  kind: 'cap',
  deviceId: 4,
  cap: 'timed-run',
  method: 'turnOnFor',
  args: { seconds: 120 },
}

describe('a remote button that ran a device for a time (D1315)', () => {
  it('is read, and saved by an older page, as the one "Turn on" with its time', () => {
    const read = readStoredMediaCommands(map(old))
    expect(read.success && read.data.roles['up']?.action).toEqual(now)
    expect(MediaCommandMapSchema.parse(map(old)).roles['up']?.action).toEqual(now)
    expect(MediaCommandMapSchema.parse(map(now)).roles['up']?.action).toEqual(now)
  })

  it('leaves every other call, and a time it cannot read, as they are', () => {
    for (const action of [
      { ...old, args: { unit: 'min' }, argUnits: undefined },
      { kind: 'cap', deviceId: 4, cap: 'timed-run', method: 'cancel' },
      { kind: 'cap', deviceId: 4, cap: 'switch', method: 'setState', args: { on: true } },
    ]) {
      expect(MediaCommandMapSchema.parse(map(action)).roles['up']?.action).toEqual(action)
    }
  })
})
