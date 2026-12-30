/** What a press on a dashboard sends, when it is pressed twice. */
import type { DeviceTile, TileRunResult } from '@dominevo/types'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import '../../../i18n'
import {
  holdClock,
  settlePrompt,
} from '../../../../../ui-library/src/composites/device-card/__tests__/settle-prompt'
import { dimmerOn } from '../../__fixtures__/controls'
import { lockLocked } from '../../__fixtures__/tiles'
import { type CommandEffects, type TileCommands, useCommands } from '../use-tile-commands'

const hub = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({ deviceTiles: { run: { mutate: hub.run } } }),
}))
vi.mock('../../admin/send-now', () => ({
  sendNow: (send: (signal: AbortSignal) => Promise<unknown>) => send(new AbortController().signal),
}))

const nothing = (): void => undefined
const EFFECTS: CommandEffects = {
  deviceId: 101,
  connected: true,
  replace: nothing,
  settle: nothing,
  reload: nothing,
}

function draw(tile: DeviceTile, seen: (commands: TileCommands) => void = nothing): void {
  function Pressed() {
    const commands = useCommands(tile, EFFECTS)
    seen(commands)
    return (
      <button
        type="button"
        onClick={() =>
          void commands.ask({ command: { via: 'run', action: 'unlock' }, label: 'Unlock' })
        }
      >
        press
      </button>
    )
  }
  render(
    <MemoryRouter>
      <ConfirmDialogProvider>
        <Pressed />
      </ConfirmDialogProvider>
    </MemoryRouter>,
  )
}

const settled = (): Promise<void> => act(async () => undefined)
const yes = (): HTMLElement =>
  within(screen.getByRole('dialog')).getByRole('button', { name: 'Unlock' })

/** Sends nothing back until it is told to. */
function waiting(): () => void {
  let answer: (result: TileRunResult) => void = nothing
  hub.run.mockImplementation(
    () =>
      new Promise<TileRunResult>((resolve) => {
        answer = resolve
      }),
  )
  return () => answer({ status: 'ok', tile: null, pending: false })
}

beforeEach(() => {
  // In braces: what this returned would run as the cleanup of each test, and the mock with it.
  hub.run.mockReset().mockResolvedValue({ status: 'ok', pending: false })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('the second of two quick presses does not answer the question of the first', async () => {
  holdClock()
  draw(lockLocked(1))
  fireEvent.click(screen.getByText('press'))
  await settled()
  fireEvent.click(yes())
  await settled()
  expect(hub.run).not.toHaveBeenCalled()
  settlePrompt()
  fireEvent.click(yes())
  await settled()
  expect(hub.run).toHaveBeenCalledOnce()
})

it('the second of two quick Enters does not either', async () => {
  holdClock()
  draw(lockLocked(1))
  fireEvent.click(screen.getByText('press'))
  await settled()
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter' })
  await settled()
  expect(hub.run).not.toHaveBeenCalled()
  settlePrompt()
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter' })
  await settled()
  expect(hub.run).toHaveBeenCalledOnce()
})

it('a lock takes no second command while the first one runs', async () => {
  const answer = waiting()
  const drawn: { commands: TileCommands | null } = { commands: null }
  draw(lockLocked(1), (commands) => {
    drawn.commands ??= commands
  })
  fireEvent.click(screen.getByText('press'))
  await settled()
  settlePrompt()
  fireEvent.click(yes())
  await settled()
  expect(hub.run).toHaveBeenCalledOnce()
  // Asked through what was drawn before the first one ran.
  await expect(
    drawn.commands?.ask({ command: { via: 'run', action: 'lock' }, label: 'Lock' }),
  ).resolves.toBe(false)
  answer()
  await settled()
  expect(hub.run).toHaveBeenCalledOnce()
})

it('a light takes the last of two', async () => {
  const answer = waiting()
  draw(dimmerOn(1))
  fireEvent.click(screen.getByText('press'))
  fireEvent.click(screen.getByText('press'))
  await settled()
  expect(hub.run).toHaveBeenCalledTimes(2)
  answer()
  await settled()
})
