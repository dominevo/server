// @vitest-environment jsdom
/** A key held down on what opens a question must not answer it: the browser goes on repeating it. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ConfirmDialogProvider, useConfirm, usePrompt } from '../confirm-dialog'
import { holdClock, settlePrompt } from '../device-card/__tests__/settle-prompt'

afterEach(cleanup)

interface AskersProps {
  readonly onAnswer: (answer: unknown) => void
}

function Askers({ onAnswer }: AskersProps) {
  const confirm = useConfirm()
  const prompt = usePrompt()
  return (
    <>
      <button
        type="button"
        onClick={() => void confirm({ title: 'Unlock?', message: 'It is locked.' }).then(onAnswer)}
      >
        lock
      </button>
      <button type="button" onClick={() => void prompt({ title: 'Name?' }).then(onAnswer)}>
        name
      </button>
      <button
        type="button"
        onClick={() =>
          void confirm({ title: 'Lock?', message: 'It is open.', deliberate: true }).then(onAnswer)
        }
      >
        door
      </button>
    </>
  )
}

async function ask(name: string): Promise<{ readonly answers: unknown[]; readonly at: Element }> {
  const answers: unknown[] = []
  render(
    <ConfirmDialogProvider>
      <Askers onAnswer={(one) => answers.push(one)} />
    </ConfirmDialogProvider>,
  )
  fireEvent.click(screen.getByText(name))
  await screen.findByRole('dialog')
  return { answers, at: document.activeElement ?? document.body }
}

describe('a key that is still held when the question opens', () => {
  it.each(['Enter', ' '])('%j does not answer it, nor press the button in focus', async (key) => {
    const { answers, at } = await ask('lock')
    // `false`: the browser is told not to press the button itself.
    expect(fireEvent.keyDown(at, { key, repeat: true })).toBe(false)
    await Promise.resolve()
    expect(answers).toEqual([])
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('Enter pressed again answers it', async () => {
    const { answers, at } = await ask('lock')
    fireEvent.keyDown(at, { key: 'Enter' })
    await waitFor(() => expect(answers).toEqual([true]))
  })

  it('in a field Enter does not send, and a space is still typed', async () => {
    const { at } = await ask('name')
    expect(at.tagName).toBe('INPUT')
    expect(fireEvent.keyDown(at, { key: 'Enter', repeat: true })).toBe(false)
    expect(fireEvent.keyDown(at, { key: ' ', repeat: true })).toBe(true)
  })
})

describe('a question asked of what is pressed in passing', () => {
  it('is not answered by the second press of a double one, and is by a later press', async () => {
    holdClock()
    const { answers, at } = await ask('door')
    fireEvent.keyDown(at, { key: 'Enter' })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    await Promise.resolve()
    expect(answers).toEqual([])
    expect(screen.getByRole('dialog')).toBeTruthy()
    settlePrompt()
    fireEvent.keyDown(at, { key: 'Enter' })
    await waitFor(() => expect(answers).toEqual([true]))
  })

  it('is called off at once', async () => {
    const { answers } = await ask('door')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(answers).toEqual([false]))
  })
})
