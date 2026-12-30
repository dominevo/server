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
import { controlRows, shownControls, unitsOf } from '../../model/tile-controls'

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

  it('of a player keep volume, mute and remote before play and the tracks', () => {
    const playing = playerPlaying(101)
    // Too narrow for the volume beside the remote: the mute stays, and what follows takes the room.
    expect(partsAt(playing, 80)).toEqual(['Mute'])
    expect(partsAt(playing, 150)).toEqual(['Mute', 'Pause'])
    expect(partsAt(playing, 177)).toEqual(['Mute', 'Pause'])
    expect(partsAt(playing, 178)).toEqual(['stepper', 'Mute'])
    expect(partsAt(playing, 198)).toEqual(['stepper', 'Mute'])
    expect(partsAt(playing, 218)).toEqual(['stepper', 'Mute', 'Pause'])
    expect(partsAt(playing, 298)).toEqual(['stepper', 'Mute', 'Pause', 'Previous', 'Next'])
    expect(partsAt(playerOff(101), 300)).toEqual(['Turn on'])
  })

  it('of a player whose main control is play lead with it, then the volume gives way to its mute', () => {
    const [volume, play, ...rest] = playerPlaying(101).rowActions ?? []
    if (!volume || !play) throw new Error('the player has no controls')
    // The hub puts the unit a person chose first.
    const chosen: DeviceTile = { ...playerPlaying(101), rowActions: [play, volume, ...rest] }
    expect(partsAt(chosen, 178)).toEqual(['Pause', 'Mute'])
    expect(partsAt(chosen, 194)).toEqual(['Pause', 'Mute', 'Previous', 'Next'])
    expect(partsAt(chosen, 218)).toEqual(['Pause', 'stepper', 'Mute'])
  })

  it('keep a value with no button beside it, where it fits', () => {
    expect(partsAt(lampOn(101), 140)).toEqual(['Turn off', 'stepper'])
  })

  it('never show a lower unit while a higher one, stepper included, is missing and would fit', () => {
    const offered = [playerPlaying(101), playerOff(101), lampOn(101)]
    const widthOf = (part: string): number => (part === 'stepper' ? 98 : 34)
    const widthOfRow = (parts: readonly string[]): number =>
      parts.reduce((sum, part) => sum + widthOf(part) + 6, -6)
    for (const one of offered) {
      const all = partsAt(one, 1000)
      const remote = one.remote === true ? 40 : 0
      for (let width = 0; width < 400; width += 1) {
        const shown = partsAt(one, width)
        const missing = all.findIndex((part) => !shown.includes(part))
        if (missing < 0) continue
        // The unit of the first part missing, whole, after everything above it.
        const units = unitsOf(one).map(({ parts }) => parts.length)
        const end = units.reduce((sum, count) => (sum > missing ? sum : sum + count), 0)
        expect(widthOfRow(all.slice(0, end)) + remote).toBeGreaterThan(width)
      }
    }
  })

  it('are spelled out on a lock, where they fit', () => {
    expect(shownControls(lockLocked(101), 300, 94).labelled).toBe(true)
    expect(shownControls(lockLocked(101), 80, 94).labelled).toBe(false)
    expect(shownControls(lampOn(101), 900, 94).labelled).toBe(false)
  })
})
