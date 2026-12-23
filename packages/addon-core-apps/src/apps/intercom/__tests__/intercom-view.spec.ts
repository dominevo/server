/**
 * What the Intercom page shows for the walkie's state. The viewer's own screen decided it in this order (planning#1305);
 * the bundle keeps it, and an answer that did not arrive is never read as "nobody to call" (planning#1475).
 */
import { describe, expect, it } from 'vitest'
import {
  bodyOf,
  hasRows,
  holdsFloor,
  isActive,
  rowDescriptionKey,
  rowIconOf,
} from '../intercom-view.js'
import { IDLE, target, walkieOf } from './host-stubs/fake-host.js'

const answered = { status: 'answered', groups: [], devices: [] } as const

describe('bodyOf', () => {
  it('claims "not set up" only from an answer of no registration', () => {
    expect(bodyOf(walkieOf({ registration: 'missing' }))).toBe('not-set-up')
    expect(bodyOf(walkieOf({ registration: 'unknown' }))).not.toBe('not-set-up')
    expect(bodyOf(walkieOf({ registration: 'pending', targets: { status: 'pending' } }))).toBe(
      'checking',
    )
  })

  it('a phone that cannot run the walkie is unsupported whatever its registration says', () => {
    const unsupported = { status: 'unsupported', why: 'no-native-module' } as const
    expect(bodyOf(walkieOf({ support: unsupported, registration: 'missing' }))).toBe('unsupported')
    expect(
      bodyOf(
        walkieOf({ support: unsupported, registration: 'pending', targets: { status: 'pending' } }),
      ),
    ).toBe('unsupported')
  })

  it('names every reason it is unsupported with the same body', () => {
    for (const why of ['web', 'no-native-module', 'switched-off'] as const) {
      expect(bodyOf(walkieOf({ support: { status: 'unsupported', why } }))).toBe('unsupported')
    }
  })

  it('checks while the support, the registration or the list has not answered', () => {
    expect(bodyOf(walkieOf({ support: { status: 'checking' } }))).toBe('checking')
    expect(bodyOf(walkieOf({ registration: 'pending' }))).toBe('checking')
    expect(bodyOf(walkieOf({ targets: { status: 'pending' } }))).toBe('checking')
  })

  it('a list the hub did not answer is its own body, not an empty list', () => {
    expect(bodyOf(walkieOf({ targets: { status: 'unanswered' } }))).toBe('unanswered')
    expect(bodyOf(walkieOf({ targets: answered }))).toBe('list')
  })

  it('a registration that could not be read still reads the list', () => {
    expect(bodyOf(walkieOf({ registration: 'unknown' }))).toBe('list')
  })
})

describe('rows', () => {
  it('a do-not-disturb or unreachable row says why, a group is a household call, a device names its owner', () => {
    expect(rowDescriptionKey(target('device:1', 'Kitchen', { state: 'dnd' }))).toBe(
      'v2.intercom.dnd',
    )
    expect(rowDescriptionKey(target('device:1', 'Kitchen', { state: 'unreachable' }))).toBe(
      'v2.intercom.unreachable',
    )
    expect(rowDescriptionKey(target('group:1', 'Family'))).toBe('v2.intercom.members')
    expect(rowDescriptionKey(target('device:1', 'Kitchen', { ownerName: 'Sam' }))).toBeNull()
  })

  it('a reason beats the group line', () => {
    expect(rowDescriptionKey(target('group:1', 'Family', { state: 'dnd' }))).toBe('v2.intercom.dnd')
  })

  it('draws a group, a device that cannot be called and a device with their own glyph', () => {
    expect(rowIconOf(target('group:1', 'Family'))).toBe('users')
    expect(rowIconOf(target('device:1', 'Kitchen', { state: 'dnd' }))).toBe('bell-off')
    expect(rowIconOf(target('device:1', 'Kitchen', { state: 'unreachable' }))).toBe('radio')
    expect(rowIconOf(target('device:1', 'Kitchen'))).toBe('radio')
  })
})

describe('the floor', () => {
  const kitchen = target('device:1', 'Kitchen')
  const living = target('device:2', 'Living room')

  it('is held while asked for and while talking, not while idle or refused', () => {
    expect(holdsFloor(IDLE)).toBe(false)
    expect(holdsFloor({ phase: 'starting', target: kitchen })).toBe(true)
    expect(holdsFloor({ phase: 'talking', target: kitchen })).toBe(true)
    expect(holdsFloor({ phase: 'refused', target: kitchen })).toBe(false)
  })

  it('only the row holding it is active', () => {
    const talk = { phase: 'talking', target: kitchen } as const
    expect(isActive(talk, kitchen)).toBe(true)
    expect(isActive(talk, living)).toBe(false)
    expect(isActive({ phase: 'refused', target: kitchen }, kitchen)).toBe(false)
    expect(isActive(IDLE, kitchen)).toBe(false)
  })

  it('has rows when either list has one', () => {
    expect(hasRows({ status: 'pending' })).toBe(false)
    expect(hasRows({ status: 'unanswered' })).toBe(false)
    expect(hasRows(answered)).toBe(false)
    expect(hasRows({ status: 'answered', groups: [], devices: [kitchen] })).toBe(true)
    expect(hasRows({ status: 'answered', groups: [kitchen], devices: [] })).toBe(true)
  })
})
