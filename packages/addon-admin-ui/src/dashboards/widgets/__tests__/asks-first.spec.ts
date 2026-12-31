import { describe, expect, it } from 'vitest'
import { alarmHome, alarmOff, dimmerOn } from '../../__fixtures__/controls'
import { lockLocked, lockUnknown } from '../../__fixtures__/tiles'
import { askingFirst } from '../../model/asks-first'
import type { TileAsk } from '../use-tile-commands'

const ask = (over: Partial<TileAsk> = {}): TileAsk => ({
  command: { via: 'run', action: 'armAway' },
  label: 'Arm away',
  ...over,
})

describe('askingFirst', () => {
  it('asks in the words of the command for a lock and an alarm without a question', () => {
    for (const tile of [alarmOff(1), alarmHome(1), lockLocked(1), lockUnknown(1)]) {
      expect(askingFirst(tile, ask()).confirm).toBe('action')
      expect(askingFirst(tile, ask({ confirm: null })).confirm).toBe('action')
    }
  })

  it('leaves the question the hub has, and everything else as it is', () => {
    const disarm = ask({ confirm: 'disarm' })
    expect(askingFirst(alarmHome(1), disarm)).toBe(disarm)
    const light = ask()
    expect(askingFirst(dimmerOn(1), light)).toBe(light)
  })
})
