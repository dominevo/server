// @vitest-environment jsdom
/** A long press opens the sheet on the tiles with several pressable parts too, and sends nothing. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { alarmOff, blind } from '../../dashboards/__fixtures__/controls'
import { detailOf } from '../../dashboards/__fixtures__/details'
import { widget } from '../../dashboards/__fixtures__/documents'
import { camera, lampOn } from '../../dashboards/__fixtures__/tiles'
import { open, pause } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { deviceWidget, servePage } from './page-hub'

const TALL = { w: 4, h: 3 }

function serve(tile: DeviceTile, one: DashboardWidget): void {
  const hub = servePage([tile], [one], TALL)
  hub.room = [tile.authority]
  host.answers.set('deviceTiles.getDetail', () => ({
    unchanged: false,
    revision: 'r',
    detail: detailOf(tile),
  }))
}

const holdAndSee = async (part: RegExp, sheet: string): Promise<void> => {
  open()
  const [first] = await screen.findAllByRole('button', { name: part }, { timeout: 3_000 })
  if (!first) throw new Error('nothing to hold')
  fireEvent.contextMenu(first)
  await screen.findByRole('dialog', { name: sheet }, { timeout: 3_000 })
  await pause()
  expect(host.attempts).toHaveLength(0)
}

beforeEach(() => resetHost())
afterEach(() => cleanup())

describe('a long press', () => {
  it('opens the sheet of a blind from its picture', async () => {
    serve(blind(1, 60, 'Shutter'), deviceWidget(1))
    await holdAndSee(/^Shutter, /, 'Shutter')
  })

  it('opens the sheet of one lamp of a room', async () => {
    serve(lampOn(1, 'Sofa'), widget('roomlights1', 'room-lights', [], { roomId: 'room1' }))
    await holdAndSee(/^Sofa, /, 'Sofa')
  })

  it('opens the sheet of an alarm from one of its modes', async () => {
    serve(alarmOff(1), deviceWidget(1))
    await holdAndSee(/night/i, 'Alarm')
  })

  it('opens the sheet of a camera', async () => {
    serve(camera(1, 'Gate camera'), widget('widget001', 'camera', [1]))
    await holdAndSee(/^Gate camera/, 'Gate camera')
  })
})
