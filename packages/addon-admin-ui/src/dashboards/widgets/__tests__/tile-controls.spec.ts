import { describe, expect, it } from 'vitest'
import {
  action,
  button,
  lampOn,
  level,
  lockLocked,
  lockUnknown,
  mute,
  offline,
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

  it('of a player on a narrow tile keep mute and power, without the volume', () => {
    const player = tile(101, {
      remote: true,
      rowActions: [
        { id: 'setLevel', parts: [level(40), mute(false)] },
        { id: 'turnOn', parts: [button('turnOff', 'Turn off')] },
      ],
    })
    const partsAt = (width: number): readonly (readonly string[])[] =>
      shownControls(player, width, 94).units.map(({ parts }) => parts.map(({ type }) => type))
    expect(partsAt(150)).toEqual([['toggle'], ['action']])
    expect(partsAt(260)).toEqual([['stepper', 'toggle'], ['action']])
  })

  it('are spelled out on a lock, where they fit', () => {
    expect(shownControls(lockLocked(101), 300, 94).labelled).toBe(true)
    expect(shownControls(lockLocked(101), 80, 94).labelled).toBe(false)
    expect(shownControls(lampOn(101), 900, 94).labelled).toBe(false)
  })
})
