import type { DeviceTile } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  action,
  button,
  lampOn,
  lockLocked,
  lockUnknown,
  offline,
  playerOff,
  playerPlaying,
  tile,
} from '../../__fixtures__/tiles'
import { controlRows, shownControls, unitsOf } from '../tile-controls'

const idsOf = (units: ReturnType<typeof unitsOf>): readonly string[] => units.map(({ id }) => id)

describe('the controls of a tile', () => {
  it('are the units of the hub, the main action not twice', () => {
    expect(idsOf(unitsOf(lampOn(101)))).toEqual(['turnOn', 'setLevel'])
  })

  it('start with the main action when the units do not hold it', () => {
    const lonely = tile(101, { primary: action('run', 'Run') })
    expect(unitsOf(lonely)).toMatchObject([{ id: 'primary', keep: true }])
  })

  it('offer both directions of an unknown state, and nothing for what is offline or runs on a phone', () => {
    expect(unitsOf(lockUnknown(101))[0]?.parts).toHaveLength(2)
    expect(unitsOf(offline(101))).toEqual([])
    const local = action('snapshot', 'Snapshot', { local: true })
    expect(unitsOf(tile(101, { primary: local }))).toEqual([])
  })

  it('drop whole units from the end when the tile is narrow, never one to keep', () => {
    expect(idsOf(shownControls(lampOn(101), 140, 94).units)).toEqual(['turnOn', 'setLevel'])
    expect(idsOf(shownControls(lampOn(101), 120, 94).units)).toEqual(['turnOn'])
    const kept = tile(101, {
      rowActions: [
        { id: 'a', parts: [button('open', 'Open')] },
        { id: 'b', parts: [button('stop', 'Stop')] },
        { id: 'c', keep: true, parts: [button('close', 'Close')] },
      ],
    })
    expect(idsOf(shownControls(kept, 40, 94).units)).toEqual(['a', 'c'])
  })

  it('use a second row on a taller tile', () => {
    expect([94, 198].map(controlRows)).toEqual([1, 3])
    expect(idsOf(shownControls(lampOn(101), 120, 198).units)).toEqual(['turnOn', 'setLevel'])
  })

  it('leave room for the remote', () => {
    const remote = { ...lampOn(101), remote: true as const }
    expect(idsOf(shownControls(remote, 140, 94).units)).toEqual(['turnOn'])
  })

  const partsAt = (of: DeviceTile, width: number, height = 94): readonly string[] =>
    shownControls(of, width, height).units.flatMap(({ parts }) =>
      parts.map((part) => (part.type === 'action' ? part.label.text : part.type)),
    )

  it('of a player give up the volume, never the mute, for what comes after it', () => {
    const playing = playerPlaying(101)
    expect(partsAt(playing, 80)).toEqual(['Mute'])
    expect(partsAt(playing, 150)).toEqual(['Mute', 'Pause'])
    expect(partsAt(playing, 198)).toEqual(['Mute', 'Pause', 'Previous', 'Next'])
    expect(partsAt(playing, 300)).toEqual(['stepper', 'Mute', 'Pause', 'Previous', 'Next'])
    expect(partsAt(playerOff(101), 300)).toEqual(['Turn on'])
  })

  it('keep a value with no button beside it, where it fits', () => {
    expect(partsAt(lampOn(101), 140)).toEqual(['Turn off', 'stepper'])
  })

  it('are never fewer on a wider tile', () => {
    const offered = [playerPlaying(101), playerOff(101), lampOn(101), lockLocked(101)]
    for (const one of offered) {
      for (const height of [94, 146, 198]) {
        const counts = Array.from(
          { length: 400 },
          (_, width) => shownControls(one, width, height).units.length,
        )
        expect(counts).toEqual([...counts].sort((a, b) => a - b))
      }
    }
  })

  it('are spelled out on a lock, where they fit', () => {
    expect(shownControls(lockLocked(101), 300, 94).labelled).toBe(true)
    expect(shownControls(lockLocked(101), 80, 94).labelled).toBe(false)
    expect(shownControls(lampOn(101), 900, 94).labelled).toBe(false)
  })
})
