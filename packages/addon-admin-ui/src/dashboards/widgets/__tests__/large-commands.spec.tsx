/**
 * A larger tile never loses a command: whatever the plain tile of a device sends when all of it is
 * pressed, every size with a large control sends too. Read by pressing, not by looking at the parts.
 */
import type { DeviceTile } from '@dominevo/types'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import '../../../i18n'
import { LARGE_DETAILS, LARGE_STATUS, LARGE_TILES } from '../../__fixtures__/demo-large'
import { DEMO_TILES } from '../../__fixtures__/demo-home'
import { widget } from '../../__fixtures__/documents'
import { NO_CONTAINERS } from '../../__fixtures__/no-containers'
import { forbidden, personClient } from '../../__fixtures__/person-client'
import { type PageTiles, PageTilesContext } from '../../data/page-tiles'
import type { GridSize } from '../../model/layout'
import { largeFormFor, largeSizesOf } from '../large/large-form'
import { WidgetTapsContext } from '../Tap'
import { unitsOf } from '../tile-controls'
import { WidgetCell } from '../WidgetCell'
import { settlePrompt } from '../../../../../ui-library/src/composites/device-card/__tests__/settle-prompt'

const hub = vi.hoisted((): { client: unknown } => ({ client: null }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => hub.client,
  useLiveEvent: () => undefined,
}))
vi.mock('../../../hooks/useConnectionHealth', () => ({
  useConnectionHealth: () => ({ kind: 'connected' }),
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))
vi.mock('../../data/send-now', () => ({
  sendNow: (send: (signal: AbortSignal) => Promise<unknown>) => send(new AbortController().signal),
}))

/** What was sent, without the numbers: a bar and a stepper ask for the same thing by other steps. */
const sent = new Set<string>()
const words = (value: unknown): string => (typeof value === 'string' ? `=${value}` : '')
const at = (input: unknown, key: string): unknown =>
  typeof input === 'object' && input !== null ? Reflect.get(input, key) : undefined

function takes(name: 'action' | 'controlId') {
  return async (input: unknown) => {
    sent.add(`${String(at(input, name))}${words(at(input, 'value'))}`)
    return { status: 'ok', pending: false }
  }
}

const TAPS = {
  pageTitle: () => undefined,
  openPage: () => undefined,
  openDevice: () => void sent.add('opens the device'),
}

const PLAIN: GridSize = { w: 2, h: 1 }

async function draw(tile: DeviceTile, size: GridSize): Promise<HTMLElement> {
  const page: PageTiles = {
    tileOf: () => ({ status: 'ok', tile }),
    stale: false,
    connected: true,
    reload: () => undefined,
    replace: () => undefined,
    settle: () => undefined,
  }
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const { container } = render(
    <QueryClientProvider client={queries}>
      <ConfirmDialogProvider>
        <MemoryRouter>
          <WidgetTapsContext.Provider value={TAPS}>
            <PageTilesContext.Provider value={page}>
              <WidgetCell
                widget={{
                  ...widget('tile0001', 'device-tile', [tile.authority]),
                  tap: { kind: 'none' },
                }}
                size={size}
              />
            </PageTilesContext.Provider>
          </WidgetTapsContext.Provider>
        </MemoryRouter>
      </ConfirmDialogProvider>
    </QueryClientProvider>,
  )
  await settled()
  // The detail brings more buttons: they are counted and pressed only when all are there.
  await waitFor(() => expect(queries.isFetching()).toBe(0))
  await settled()
  return container
}

const settled = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r))))

const pressable = (tile: HTMLElement): readonly HTMLElement[] => [
  ...within(tile).queryAllByRole<HTMLButtonElement>('button'),
  ...within(tile).queryAllByRole('slider'),
]

/** Presses one thing, its answer to a question, and one line of the menu it opened. */
async function press(target: HTMLElement | undefined, line: number): Promise<number> {
  if (!target) return 0
  const point = { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 50, clientY: 50 }
  fireEvent.pointerDown(target, point)
  fireEvent.pointerUp(target, point)
  fireEvent.click(target, point)
  await settled()
  const question = screen.queryByRole('dialog')
  const yes = question ? within(question).getAllByRole('button').at(-1) : undefined
  if (yes) {
    settlePrompt()
    fireEvent.click(yes)
  }
  const lines = screen.queryAllByRole('menuitem')
  const chosen = lines[line]
  if (chosen) fireEvent.click(chosen)
  await settled()
  return lines.length
}

/** Everything a tile sends. Each press is on a tile drawn anew; leaving it sends what a stepper holds. */
async function commandsOf(tile: DeviceTile, size: GridSize): Promise<ReadonlySet<string>> {
  sent.clear()
  const count = pressable(await draw(tile, size)).length
  cleanup()
  for (let one = 0; one < count; one += 1) {
    let lines = 1
    for (let line = 0; line < lines; line += 1) {
      lines = await press(pressable(await draw(tile, size))[one], line)
      cleanup()
      await settled()
    }
  }
  return new Set(sent)
}

let refused: readonly string[] = []
beforeEach(() => {
  // Room for all of the plain tile.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1000, 400),
  )
  const status = async (input: unknown) => LARGE_STATUS.get(Number(at(input, 'deviceId'))) ?? null
  const made = personClient({
    'deviceTiles.run': takes('action'),
    'deviceTiles.runControl': takes('controlId'),
    'deviceTiles.listSections': async () => NO_CONTAINERS,
    'deviceTiles.getTiles': async (input) => ({
      unchanged: false,
      revision: 't',
      tiles: LARGE_TILES.filter(({ authority }) =>
        [at(input, 'deviceIds')].flat().includes(authority),
      ),
    }),
    'deviceTiles.getDetail': async (input) => {
      const detail = LARGE_DETAILS.find((one) => one.tile.authority === at(input, 'deviceId'))
      if (!detail) throw forbidden()
      return { unchanged: false, revision: 'd', detail }
    },
    'alarmPanel.getStatus': status,
    'mediaPlayer.getStatus': status,
  })
  hub.client = made.client
  refused = made.refused
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  expect(refused).toEqual([])
})

const CASES = [
  ...new Map([...DEMO_TILES, ...LARGE_TILES.map((one) => [one.authority, one] as const)]),
]
  .map(([, tile]) => tile)
  .flatMap((tile) =>
    [...largeSizesOf(tile), { w: 4, h: 4 }]
      .filter((size) => largeFormFor(tile, size) !== null)
      .map((size) => ({ what: `${tile.name} (${tile.authority}, ${tile.state})`, tile, size })),
  )

it('there are large controls to compare', () => expect(CASES.length).toBeGreaterThan(30))

/** What it is already in: a button that is lit is not pressed again. */
const alreadyIn = (tile: DeviceTile): readonly string[] =>
  unitsOf(tile)
    .flatMap(({ parts }) => parts)
    .flatMap((part) =>
      part.type === 'choice' && part.command.via === 'run' && part.current !== null
        ? [`${part.command.action}=${part.current}`]
        : [],
    )

it.each(CASES)('$what at $size.w x $size.h sends all its plain tile does', async (one) => {
  const plain = await commandsOf(one.tile, PLAIN)
  expect(plain.size).toBeGreaterThan(0)
  const large = await commandsOf(one.tile, one.size)
  const lost = [...plain].filter((command) => !large.has(command))
  expect(lost.filter((command) => !alreadyIn(one.tile).includes(command))).toEqual([])
})
