import { act, fireEvent, type RenderOptions, screen, within } from '@testing-library/react'
import { ConfirmDialogProvider } from '../../confirm-dialog'
import { settlePrompt } from '../../device-card/__tests__/settle-prompt'

/** Draws a control where its question can be asked, as the app does. */
export const ASKING: Pick<RenderOptions, 'wrapper'> = { wrapper: ConfirmDialogProvider }

/** Says yes, or no, to the question on screen, once it has settled. */
export async function answer(word: string): Promise<void> {
  settlePrompt()
  await act(async () => {
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: word }))
  })
}

/** jsdom has no `showModal`: a `Dialog` of the library (the code of an alarm) needs one. */
export function stubModal(): void {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false
  }
}

/** Types a code on the pad on screen and sends it. */
export async function typeCode(code: string, word: string): Promise<void> {
  for (const digit of code) fireEvent.click(screen.getByRole('button', { name: digit }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: word }))
  })
}
