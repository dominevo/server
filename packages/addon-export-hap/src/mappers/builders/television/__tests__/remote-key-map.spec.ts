import { Characteristic } from '@homebridge/hap-nodejs'
import { describe, expect, it } from 'vitest'
import { roleForRemoteKey } from '../remote-key-map.js'

const ALL = ['up', 'down', 'left', 'right', 'ok', 'back', 'exit', 'info', 'next', 'previous']

describe('roleForRemoteKey', () => {
  it('maps the arrows, select, back, exit and information to roles', () => {
    expect(roleForRemoteKey(Characteristic.RemoteKey.ARROW_UP, ALL, null)).toBe('up')
    expect(roleForRemoteKey(Characteristic.RemoteKey.ARROW_RIGHT, ALL, null)).toBe('right')
    expect(roleForRemoteKey(Characteristic.RemoteKey.SELECT, ALL, null)).toBe('ok')
    expect(roleForRemoteKey(Characteristic.RemoteKey.BACK, ALL, null)).toBe('back')
    expect(roleForRemoteKey(Characteristic.RemoteKey.EXIT, ALL, null)).toBe('exit')
    expect(roleForRemoteKey(Characteristic.RemoteKey.INFORMATION, ALL, null)).toBe('info')
    expect(roleForRemoteKey(Characteristic.RemoteKey.NEXT_TRACK, ALL, null)).toBe('next')
    expect(roleForRemoteKey(Characteristic.RemoteKey.PREVIOUS_TRACK, ALL, null)).toBe('previous')
  })

  it('answers null for a key the player does not list', () => {
    expect(roleForRemoteKey(Characteristic.RemoteKey.ARROW_UP, ['down'], null)).toBeNull()
    expect(roleForRemoteKey(Characteristic.RemoteKey.REWIND, ALL, null)).toBeNull()
  })

  it('PLAY_PAUSE is the toggle when listed, else the role that fits the state', () => {
    const key = Characteristic.RemoteKey.PLAY_PAUSE
    expect(roleForRemoteKey(key, ['play_pause', 'play', 'pause'], 'playing')).toBe('play_pause')
    expect(roleForRemoteKey(key, ['play', 'pause'], 'playing')).toBe('pause')
    expect(roleForRemoteKey(key, ['play', 'pause'], 'paused')).toBe('play')
    expect(roleForRemoteKey(key, ['play'], 'playing')).toBe('play')
    expect(roleForRemoteKey(key, ['up'], 'playing')).toBeNull()
  })
})
