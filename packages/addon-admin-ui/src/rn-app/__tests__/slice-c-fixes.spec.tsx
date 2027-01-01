// @vitest-environment jsdom
/**
 * What the review of the phone half asked for: the one battery read asks only for the chips of one
 * device, a key that is not sent leaves a line in the log, and of two keys held one after the other
 * the finger that lifts from the first ends nothing of the second.
 */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardChip } from '@dominevo/types/client'
import { cleanup, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lampOff } from '../../dashboards/__fixtures__/tiles'
import { useRemoteKeys } from '../commands/use-remote-keys'
import { open, pause } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(cleanup)

const HELD_MS = 500

describe('the battery read of the chips', () => {
  it('asks for the chips of one device, never for the people of another chip', async () => {
    const asked: unknown[] = []
    host.answers.set('deviceTiles.readValues', (input: unknown) => {
      asked.push(input)
      const items: readonly unknown[] = Reflect.get(Object(input), 'items')
      return { items: items.map(() => ({ value: 40, quantity: null, display: null })) }
    })
    const tiles: readonly DeviceTile[] = [lampOff(4, 'Sofa')]
    const chips: readonly DashboardChip[] = [
      { id: 'chipchip004', source: 'device', devices: [4], show: 'battery' },
      { id: 'chipchip005', source: 'people', devices: [7, 8, 9], show: 'battery' },
    ]
    const hub = servePage(tiles, [])
    hub.chips = chips
    open()
    await screen.findByTestId('chip-chipchip004', {}, { timeout: 3_000 })
    const devices = asked.flatMap((input) => {
      const items: readonly { readonly deviceId: number }[] = Reflect.get(Object(input), 'items')
      return items.map((one) => one.deviceId)
    })
    expect([...new Set(devices)]).toEqual([4])
  })
})

describe('the keys of a remote-style tile', () => {
  const sent = (): string[] => host.sent.map((one) => one.path)
  const notSent = (): unknown[] =>
    host.logs.filter((one) => one.message.startsWith('a remote key was not sent'))

  beforeEach(() => {
    host.commands.set('remote.sendCommand', () => ({ status: 'sent', sends: 1 }))
    host.commands.set('remote.holdStart', () => ({
      status: 'started',
      holdId: `h${sent().length}`,
      leaseMs: 5_000,
      periodMs: 100,
    }))
    host.commands.set('remote.holdStop', () => ({ stopped: true }))
  })

  it('says in the log that a key was not sent, and why', () => {
    const inert = renderHook(() => useRemoteKeys(7, { inert: true }, vi.fn()))
    inert.result.current.tap('volume_up')
    const unsure = renderHook(() => useRemoteKeys(7, { inert: false, withheld: 'power' }, vi.fn()))
    unsure.result.current.tap('power')
    expect(sent()).toEqual([])
    expect(notSent()).toEqual([
      {
        message: 'a remote key was not sent: the tile may not send now',
        data: { tags: { deviceId: 7 }, role: 'volume_up' },
      },
      {
        message: 'a remote key was not sent: its last press has no known end',
        data: { tags: { deviceId: 7 }, role: 'power' },
      },
    ])
  })

  it('keeps the second key held when the finger lifts from the first', async () => {
    const { result } = renderHook(() => useRemoteKeys(7, { inert: false }, vi.fn()))
    result.current.down('volume_up')
    await pause(HELD_MS)
    result.current.down('channel_up')
    await pause(HELD_MS)
    expect(sent().filter((path) => path === 'remote.holdStart')).toHaveLength(2)
    const stops = (): number => sent().filter((path) => path === 'remote.holdStop').length
    expect(stops()).toBe(1)
    result.current.up('volume_up')
    await pause(20)
    expect(stops()).toBe(1)
    result.current.up('channel_up')
    await pause(20)
    expect(stops()).toBe(2)
  })

  it('does not take the lift of the first key for a press of it', async () => {
    const { result } = renderHook(() => useRemoteKeys(7, { inert: false }, vi.fn()))
    result.current.down('volume_up')
    await pause(HELD_MS)
    result.current.down('channel_up')
    result.current.up('volume_up')
    result.current.tap('volume_up')
    result.current.up('channel_up')
    result.current.tap('channel_up')
    await pause(20)
    expect(sent().filter((path) => path === 'remote.sendCommand')).toHaveLength(1)
  })
})

describe('a rocker in a tile much taller than its keys', () => {
  it('stops growing, and stands in the middle of the room left', async () => {
    const { playerPlaying } = await import('../../dashboards/__fixtures__/tiles')
    const { deviceWidget } = await import('./page-hub')
    const tv: DeviceTile = { ...playerPlaying(1, 'TV'), remote: true }
    servePage([tv], [{ ...deviceWidget(1), look: { style: 'remote' } }], { w: 2, h: 6 })
    const roles = ['volume_up', 'volume_down', 'channel_up', 'channel_down']
    host.answers.set('remote.getLayout', () => ({
      columns: 4,
      rows: 8,
      buttons: roles.map((role, i) => ({ id: `b${i}`, role })),
    }))
    host.answers.set('mediaPlayerCommands.describe', () => ({
      roles: roles.map((role) => ({ role, resolution: 'native' })),
      power: 'toggle',
      sources: [],
    }))
    open()
    const rocker = await screen.findByTestId('rocker-volume', {}, { timeout: 3_000 })
    const styleOf = (one: Element | null): unknown =>
      JSON.parse(one?.getAttribute('data-style') ?? '{}')
    expect(styleOf(rocker)).toMatchObject({ height: '100%', maxHeight: 148 })
    expect(styleOf(screen.getByTestId('rockers'))).toMatchObject({ alignItems: 'center' })
  })
})
