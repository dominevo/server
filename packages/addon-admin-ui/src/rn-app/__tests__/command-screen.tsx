/** What the specs of the commands share: the app on screen, its presses and what was sent. */
import type { DeviceTile } from '@dominevo/types'
import { REQUEST_SETTLE_MS } from '@dominevo/ui-library/headless'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, type RenderResult, render, screen, within } from '@testing-library/react'
import App from '../index'
import { host } from './host-stubs/viewer-kit'

export function open(): RenderResult {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queries}>
      <App />
    </QueryClientProvider>,
  )
}

export const button = (name: string): Promise<HTMLElement> =>
  screen.findByRole('button', { name: new RegExp(`^${name}($|, )`) }, { timeout: 3_000 })
export const press = async (name: string): Promise<void> => {
  fireEvent.click(await button(name))
}
export const dialog = (): HTMLElement | null => screen.queryByRole('dialog')
export const said = (words: string): Promise<HTMLElement> => screen.findByText(words)
export const pause = (ms = 20): Promise<void> =>
  act(async () => new Promise((done) => setTimeout(done, ms)))

/** The button of the question, without waiting for it to settle. */
export const yesNow = (action: string): void => {
  const asked = dialog()
  if (!asked) throw new Error('no question is open')
  fireEvent.click(within(asked).getByRole('button', { name: action }))
}

/** A yes given by somebody who has read the question. */
export const yes = async (action: string): Promise<void> => {
  await pause(REQUEST_SETTLE_MS + 20)
  yesNow(action)
}

export const reads = (): number => host.calls.filter((one) => one === 'deviceTiles.getTiles').length
export const ok = (answer: Partial<{ tile: DeviceTile | null; pending: boolean }> = {}) => ({
  status: 'ok',
  tile: null,
  pending: false,
  ...answer,
})
export const answers = (answer: () => unknown): void =>
  void host.commands.set('deviceTiles.run', answer)
export const sent = (): unknown[] =>
  host.sent.map((one) => Reflect.get(Object(one.input), 'action'))
