/**
 * The commands of a page: what is sent, what is asked first, what is said when it did not run or may
 * not have, and everything that must send nothing.
 */
import type { DeviceTile } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { alarmWithCode, garage } from '../../dashboards/__fixtures__/controls'
import { lampOff, lampOn, lockLocked, scene, tile } from '../../dashboards/__fixtures__/tiles'
import App from '../index'
import { change, commandError, fireDeviceChange, host, resetHost } from './host-stubs/viewer-kit'
import { deviceWidget, servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(cleanup)

function open() {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queries}>
      <App />
    </QueryClientProvider>,
  )
}

const button = (name: string): Promise<HTMLElement> =>
  screen.findByRole('button', { name: new RegExp(`^${name}($|, )`) }, { timeout: 3_000 })
const press = async (name: string): Promise<void> => {
  fireEvent.click(await button(name))
}
const dialog = (): HTMLElement | null => screen.queryByRole('dialog')
const said = (words: string): Promise<HTMLElement> => screen.findByText(words)
const reads = (): number => host.calls.filter((one) => one === 'deviceTiles.getTiles').length
const ok = (answer: Partial<{ tile: DeviceTile | null; pending: boolean }> = {}) => ({
  status: 'ok',
  tile: null,
  pending: false,
  ...answer,
})
const answers = (answer: () => unknown): void => void host.commands.set('deviceTiles.run', answer)
const sent = () => host.sent.map((one) => Reflect.get(Object(one.input), 'action'))

describe('a command from a tile', () => {
  it('is sent once, with a deadline, and shows what the hub answers', async () => {
    servePage([lampOff(1, 'Sofa')])
    answers(() => ok({ tile: lampOn(1, 'Sofa') }))
    open()

    await press('Sofa')

    await waitFor(async () => expect((await button('Sofa')).textContent).toContain('60%'))
    expect(sent()).toEqual(['turnOn'])
    expect(host.sent[0]?.options?.deadlineMs).toBeGreaterThan(0)
    expect(host.sent[0]?.options?.signal).toBeDefined()
  })

  it('is one for two quick taps', async () => {
    servePage([lampOff(1, 'Sofa')])
    answers(() => new Promise(() => {}))
    open()
    const sofa = await button('Sofa')

    fireEvent.click(sofa)
    fireEvent.click(sofa)

    await said('Sofa').catch(() => null)
    expect(sent()).toEqual(['turnOn'])
    expect((await button('Sofa')).getAttribute('aria-label')).toContain('Running')
  })

  it('runs a scene', async () => {
    servePage([scene(1, 'Good night')])
    answers(() => ok())
    open()

    await press('Good night')

    await waitFor(() => expect(sent()).toEqual(['run']))
  })

  it('goes to the main child of a container, under the name the person knows', async () => {
    const hub = servePage([lampOff(2, 'Channel 1')])
    hub.tiles.set(9, { ...lampOff(2, 'Garden'), ref: { kind: 'device', deviceId: 2 } })
    hub.containers = [{ id: 9, primaryChildId: 2, childIds: [2] }]
    answers(() => ok())
    open()

    await press('(Garden|Channel 1)')

    await waitFor(() => expect(host.sent).toHaveLength(1))
    expect(Reflect.get(Object(host.sent[0]?.input), 'deviceId')).toBe(2)
  })

  it('is one for each light of a group, and for the pressed one only', async () => {
    const hub = servePage(
      [lampOff(1, 'Sofa'), lampOff(2, 'Shelf')],
      [{ ...deviceWidget(1), widgetId: 'room-lights', devices: [], config: { roomId: 'room1' } }],
      { w: 4, h: 2 },
    )
    hub.room = [1, 2]
    answers(() => ok())
    open()

    await press('Shelf')

    await waitFor(() => expect(host.sent).toHaveLength(1))
    expect(Reflect.get(Object(host.sent[0]?.input), 'deviceId')).toBe(2)
  })
})

describe('what did not run, or may not have', () => {
  it('says the hub refused it, with its reason, and reads again', async () => {
    servePage([lampOff(1, 'Sofa')])
    answers(() => ({ status: 'refused', reason: 'no-access' }))
    open()
    await button('Sofa')
    const before = reads()

    await press('Sofa')

    await said('You cannot do this')
    await waitFor(() => expect(reads()).toBeGreaterThan(before))
  })

  it('says it was not sent, and sends again only when asked', async () => {
    servePage([lampOff(1, 'Sofa')])
    answers(() => {
      throw commandError('not-sent')
    })
    open()
    await press('Sofa')
    await said('Not sent: the hub is not connected')
    expect(sent()).toHaveLength(1)

    answers(() => ok({ tile: lampOn(1, 'Sofa') }))
    fireEvent.click(screen.getByText('Retry'))

    await waitFor(() => expect(sent()).toHaveLength(2))
  })

  it('does not know whether it ran when the hub leaves during it, and only reads', async () => {
    servePage([lampOff(1, 'Sofa')])
    let lost: (error: Error) => void = () => {}
    answers(() => new Promise((_, reject) => (lost = reject)))
    open()
    await press('Sofa')

    act(() => change({ status: 'offline' }))
    await act(async () => lost(commandError('unknown')))
    await said('No answer: it may have run')
    await press('Sofa')
    act(() => change({ status: 'connected' }))
    const before = reads()
    fireEvent.click(screen.getByText('Check'))

    await waitFor(() => expect(reads()).toBeGreaterThan(before))
    await waitFor(() => expect(screen.queryByText('No answer: it may have run')).toBeNull())
    expect(sent()).toHaveLength(1)
  })

  it('takes a time out of the hub for not knowing', async () => {
    servePage([lampOff(1, 'Sofa')])
    answers(() => {
      throw commandError('refused', 'TIMEOUT')
    })
    open()

    await press('Sofa')

    await said('No answer: it may have run')
  })
})

describe('a lock, a garage, an alarm', () => {
  it('asks first, naming the device and the action, and sends at the yes', async () => {
    servePage([lockLocked(1, 'Front door')])
    answers(() => ok())
    open()

    await press('Front door')
    expect(sent()).toEqual([])
    expect(dialog()?.textContent).toContain('Unlock Front door?')
    expect(dialog()?.textContent).toContain('State now: Locked.')
    fireEvent.click(screen.getByText('Unlock: Front door'))

    await waitFor(() => expect(sent()).toEqual(['unlock']))
    expect(dialog()).toBeNull()
  })

  it('asks before a garage moves', async () => {
    servePage([garage(1)])
    open()

    await press('Garage door')

    expect(dialog()?.textContent).toContain('Open Garage door?')
    expect(sent()).toEqual([])
  })

  it('leaves an alarm that wants a code to the web page', async () => {
    servePage([alarmWithCode(1)])
    open()

    await press('Alarm')

    await said('Opens on the web page')
    expect(dialog()).toBeNull()
    expect(sent()).toEqual([])
  })

  it.each([
    [
      'the device is removed',
      (hub: ReturnType<typeof servePage>) => {
        hub.tiles.delete(1)
        fireDeviceChange(1)
      },
    ],
    ['the app goes to the background', () => change({ frameActive: false })],
  ])('closes the question when %s, and sends nothing', async (_, happens) => {
    const hub = servePage([lockLocked(1, 'Front door')])
    open()
    await press('Front door')

    act(() => happens(hub))

    await waitFor(() => expect(dialog()).toBeNull())
    expect(sent()).toEqual([])
  })

  it('sends nothing at a yes given after the hub went away, and says so', async () => {
    servePage([lockLocked(1, 'Front door')])
    answers(() => ok())
    open()
    await press('Front door')

    act(() => change({ status: 'offline' }))
    fireEvent.click(screen.getByText('Unlock: Front door'))

    await said('Not sent: the hub is not connected')
    expect(sent()).toEqual([])
  })

  it('sends nothing at a yes given over a state that changed meanwhile', async () => {
    const hub = servePage([lockLocked(1, 'Front door')])
    answers(() => ok())
    open()
    await press('Front door')

    hub.tiles.set(1, { ...lockLocked(1, 'Front door'), stateText: tile(1, {}).stateText })
    const before = reads()
    act(() => fireDeviceChange(1))
    await waitFor(() => expect(reads()).toBeGreaterThan(before))
    await act(async () => new Promise((done) => setTimeout(done, 20)))
    fireEvent.click(screen.getByText('Unlock: Front door'))

    await said('The state has changed, try again')
    expect(dialog()).toBeNull()
    expect(sent()).toEqual([])
  })
})

describe('a tile from before', () => {
  it('sends nothing at a yes given after the hub could no longer be read, and says so', async () => {
    servePage([lockLocked(1, 'Front door')])
    answers(() => ok())
    open()
    await press('Front door')

    host.answers.set('deviceTiles.getTiles', () => {
      throw new Error('gone')
    })
    const before = reads()
    act(() => fireDeviceChange(1))
    await waitFor(() => expect(reads()).toBeGreaterThan(before))
    await act(async () => new Promise((done) => setTimeout(done, 20)))
    fireEvent.click(screen.getByText('Unlock: Front door'))

    await said('Not sent: the state shown is old')
    expect(sent()).toEqual([])
  })
})
