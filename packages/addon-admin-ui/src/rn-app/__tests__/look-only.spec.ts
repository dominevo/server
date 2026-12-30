/** Every kind of tile is drawn to be looked at, until the app sends commands. */
import type { DeviceTile } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import * as tiles from '../../dashboards/__fixtures__/tiles'
import { mapWidget } from '../map/widget'

const WORDS = (key: string): string => key

const drawnFor = (kind: string, tile: DeviceTile, w: number, h: number) =>
  mapWidget(
    {
      widget: widget('widget001', kind, [tile.authority]),
      size: { w, h },
      text: WORDS,
      language: 'en',
      stale: false,
    },
    { tileOf: () => ({ status: 'ok', tile }), room: { status: 'nothing' }, trend: null },
  )

const EVERY: readonly (readonly [string, DeviceTile])[] = [
  ['device-tile', tiles.lampOn(1)],
  ['device-tile', tiles.lockLocked(2)],
  ['device-tile', tiles.playerPlaying(3)],
  ['device-tile', tiles.scene(4)],
  ['device-tile', tiles.offline(5)],
  ['camera', tiles.camera(6)],
]

describe('a tile of the app before it sends anything', () => {
  it.each([
    [1, 1],
    [2, 1],
    [4, 2],
  ])('is look only, %s by %s', (w, h) => {
    for (const [kind, tile] of EVERY) {
      expect(drawnFor(kind, tile, w, h).data.readOnly).toBe(true)
    }
  })
})
