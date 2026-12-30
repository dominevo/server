/** How often the tiles of a page are drawn again, by what happens around them. */

import type * as UiLibraryModule from '@dominevo/ui-library'
import { act, cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as TileWidgetModule from '../../widgets/DeviceTileWidget'
import '../../../i18n'
import i18n from '../../../i18n'
import { reportSdkConnectionState } from '../../../lib/connection-health'
import { widget } from '../../__fixtures__/documents'
import { personClient } from '../../__fixtures__/person-client'
import { lampOff } from '../../__fixtures__/tiles'
import { openWidget, roomsWith, tilesFrom } from './room-host'

const hub = vi.hoisted(() => ({
  client: { current: null as unknown },
  listeners: new Set<{ category: string; listen: (event: unknown) => void }>(),
  getTiles: vi.fn(),
  renders: { count: 0 },
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const { useEffect, useRef } = await import('react')
  return {
    ...(await importOriginal<typeof UiLibraryModule>()),
    useTrpcClient: () => hub.client.current,
    useLiveEvent: (category: string, listener: (event: unknown) => void) => {
      const latest = useRef(listener)
      latest.current = listener
      useEffect(() => {
        const one = { category, listen: (event: unknown) => latest.current(event) }
        hub.listeners.add(one)
        return () => void hub.listeners.delete(one)
      }, [category])
    },
  }
})
vi.mock('../../widgets/DeviceTileWidget', async (importOriginal) => {
  const real = await importOriginal<typeof TileWidgetModule>()
  return {
    DeviceTileWidget: (props: Parameters<typeof real.DeviceTileWidget>[0]) => {
      hub.renders.count += 1
      return <real.DeviceTileWidget {...props} />
    },
  }
})
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))

const passes = (ms: number): Promise<void> =>
  act(async () => void (await new Promise((done) => setTimeout(done, ms))))

/** How many times the tiles were drawn since the last call. */
function drawn(): number {
  const { count } = hub.renders
  hub.renders.count = 0
  return count
}

beforeEach(() => {
  const tiles = [lampOff(1, 'One'), lampOff(2, 'Two'), lampOff(3, 'Three')]
  hub.getTiles.mockReset().mockImplementation(tilesFrom(() => tiles))
  hub.client.current = personClient({
    'deviceTiles.listSections': async () => roomsWith([1, 2, 3]),
    'deviceTiles.getTiles': hub.getTiles,
  }).client
})
afterEach(async () => {
  cleanup()
  act(() => reportSdkConnectionState('connected'))
  await act(async () => void (await i18n.changeLanguage('en')))
})

function changes(deviceId: number): void {
  act(() => {
    for (const { category, listen } of hub.listeners) {
      if (category !== 'device.state-changed') continue
      listen({ data: { deviceId }, source: { type: 'device', id: deviceId } })
    }
  })
}

const asked = (): number => hub.getTiles.mock.calls.length

describe('the tiles of a page are drawn again', () => {
  it('only for what concerns them', async () => {
    await openWidget(
      widget('tile0001', 'device-tile', [1]),
      widget('tile0002', 'device-tile', [2]),
      widget('tile0003', 'device-tile', [3]),
    )
    await screen.findByText('Three')
    await passes(100)
    const seen: Record<string, number> = { opened: drawn() }

    let reads = asked()
    changes(999)
    await passes(600)
    seen.otherDevice = drawn()
    seen.otherDeviceReads = asked() - reads

    reads = asked()
    changes(2)
    await passes(600)
    seen.ownDevice = drawn()
    seen.ownDeviceReads = asked() - reads

    act(() => reportSdkConnectionState('disconnected'))
    await passes(100)
    seen.hubAway = drawn()
    act(() => reportSdkConnectionState('connected'))
    await passes(600)
    seen.hubBack = drawn()

    await act(async () => void (await i18n.changeLanguage('it')))
    await passes(100)
    seen.language = drawn()

    // Three tiles: the numbers are multiples of three.
    expect(seen).toEqual({
      opened: 6,
      otherDevice: 0,
      otherDeviceReads: 0,
      ownDevice: 3,
      ownDeviceReads: 1,
      hubAway: 3,
      hubBack: 6,
      language: 6,
    })
  })
})
