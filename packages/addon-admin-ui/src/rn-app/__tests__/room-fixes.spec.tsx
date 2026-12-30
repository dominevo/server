/** What the first pictures of a room got wrong: who is looking, the numbers, the player, the lines. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import { lampOff, lampOn, playerPlaying, reading, tile } from '../../dashboards/__fixtures__/tiles'
import App from '../index'
import { trendOf } from '../map/trend'
import { host, resetHost } from './host-stubs/viewer-kit'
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

const found = (name: string): Promise<HTMLElement> =>
  screen.findByRole('button', { name: new RegExp(`^${name}($|, )`) }, { timeout: 3_000 })
const absent = (name: string): boolean =>
  screen.queryByRole('button', { name: new RegExp(`^${name}($|, )`) }) === null

const plug = (id: number, name: string) => tile(id, { name })
const forPeople = (deviceId: number, mode: 'only' | 'except', userIds: string[]) => ({
  ...deviceWidget(deviceId),
  visible: { people: { mode, userIds } },
})
const iAm = (id: string): void =>
  void host.answers.set('auth.me', () => ({ id, username: id, isAdmin: true }))

describe('a rule about who is looking', () => {
  const page = () =>
    servePage(
      [plug(1, 'Iron'), plug(2, 'Secret'), plug(3, 'Others')],
      [deviceWidget(1), forPeople(2, 'only', ['alice']), forPeople(3, 'except', ['alice'])],
    )

  it('is followed for the person the hub says is signed in, and again for the next', async () => {
    page()
    iAm('alice')
    const first = open()
    await found('Secret')
    expect(absent('Others')).toBe(true)
    first.unmount()

    iAm('bob')
    open()
    await found('Others')
    expect(absent('Secret')).toBe(true)
  })

  it.each([
    ['the hub does not say', undefined],
    [
      'the read fails',
      (): never => {
        throw new Error('no')
      },
    ],
    ['the answer is not a person', () => ({ nobody: true })],
  ])('hides what carries it while %s', async (_why, answer) => {
    page()
    if (answer) host.answers.set('auth.me', answer)
    open()

    await found('Iron')
    await waitFor(() => expect(host.calls).toContain('auth.me'))
    expect(absent('Secret')).toBe(true)
    expect(absent('Others')).toBe(true)
  })
})

describe('the words and numbers of a page', () => {
  it('asks the hub for its words in the language of the app', async () => {
    host.language = 'it'
    const hub = servePage([plug(1, 'Iron')])
    const asked: unknown[] = []
    const answer = host.answers.get('deviceTiles.getTiles')
    host.answers.set('deviceTiles.getTiles', (input) => {
      asked.push(Reflect.get(Object(input), 'locale'))
      return answer?.(input)
    })
    open()

    await found('Iron')
    expect(hub.asked).toContain(1)
    expect(asked).toEqual(['it'])
  })

  it('writes a number of the hub as the numbers it writes itself', async () => {
    host.language = 'it'
    servePage([reading(4, 'temperature', 'Hall', '21.4 °C')], undefined, { w: 2, h: 2 })
    open()

    await found('Hall')
    expect(screen.getByText('21,4°')).toBeTruthy()
  })

  it('counts the lights that are on in words of the language', async () => {
    host.language = 'it'
    const hub = servePage(
      [lampOn(2, 'Sofa'), lampOn(3, 'Desk'), lampOff(5, 'Wall')],
      [widget('roomlights1', 'room-lights', [], { roomId: 'room1' })],
      { w: 4, h: 2 },
    )
    hub.room = [2, 3, 5]
    open()

    await found('Sofa')
    expect(screen.getByText('2 accese')).toBeTruthy()
    for (const name of ['Sofa', 'Desk', 'Wall']) {
      // Equal columns: none has a width of its own.
      const lamp = await found(name)
      expect(lamp.getAttribute('data-box')).not.toContain('width')
    }
  })
})

describe('a player that is playing', () => {
  const status = (type: string) => ({
    state: 'playing',
    currentMedia: {
      type,
      title: 'Evening music',
      imageUrl: '/api/art/1',
    },
    position: null,
    duration: null,
    volumeLevel: 0.3,
    isMuted: false,
    source: '',
    availableSources: [],
    shuffle: null,
    repeat: null,
    lastChangedAt: 1,
  })

  it('shows the title, the device under it, and the artwork from the hub', async () => {
    servePage([playerPlaying(6, 'Speaker')], undefined, { w: 4, h: 1 })
    host.answers.set('mediaPlayer.getStatus', () => status('music'))
    open()

    const one = await found('Evening music')
    expect(one.getAttribute('aria-label')).toBe('Evening music, Speaker')
    const art = await screen.findByTestId('image')
    expect(art.getAttribute('data-uri')).toBe('https://hub.test/api/art/1')
  })

  it('has a music icon where music plays and it gives no artwork, not a screen', async () => {
    servePage([playerPlaying(6, 'Speaker')], undefined, { w: 4, h: 1 })
    host.answers.set('mediaPlayer.getStatus', () => ({
      ...status('music'),
      currentMedia: { type: 'music', title: 'Evening music' },
    }))
    open()

    const one = await found('Evening music')
    expect(one.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('music')
  })
})

describe('the line of a day', () => {
  const HOUR = 3_600_000
  const point = (t: number, value: number) => ({
    t,
    samples: 1,
    mean: value,
    twMean: value,
    min: value,
    max: value,
    last: value,
    delta: null,
    state: null,
    states: null,
  })

  it('takes a step in small steps, and never leaves what was read', () => {
    const trend = trendOf({
      info: { scope: '', source: 'cap' },
      result: {
        resolution: '1h',
        truncated: false,
        series: [
          {
            scope: '',
            before: null,
            points: [point(0, 20), point(12 * HOUR, 22)],
            derivedFrom: null,
          },
        ],
      },
      from: 0,
      to: 24 * HOUR,
    })

    const samples = (trend?.samples ?? []).flatMap((one) => one ?? [])
    const jumps = samples.slice(1).map((one, i) => Math.abs(one - (samples[i] ?? one)))
    expect(Math.max(...jumps)).toBeLessThan(1)
    expect(Math.min(...samples)).toBe(20)
    expect(Math.max(...samples)).toBe(22)
    expect([trend?.low, trend?.high]).toEqual([20, 22])
  })
})
