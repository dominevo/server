// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PageSaveProvider, usePageSaveSection } from '../page-save'

afterEach(cleanup)

interface CardProps {
  readonly id: string
  readonly save: () => Promise<void>
  readonly problem?: string
}

/** A card with a draft: typing makes it dirty, a successful save makes it clean again. */
function Card({ id, save, problem }: CardProps) {
  const [draft, setDraft] = useState('')
  const hosted = usePageSaveSection(id, {
    label: `Card ${id}`,
    pendingCount: draft === '' ? 0 : 1,
    problem: draft === '' ? undefined : problem,
    save: async () => {
      await save()
      setDraft('')
    },
    discard: () => setDraft(''),
  })
  return (
    <div>
      <input aria-label={id} value={draft} onChange={(e) => setDraft(e.target.value)} />
      <span data-testid={`hosted-${id}`}>{String(hosted)}</span>
    </div>
  )
}

function page(a: CardProps, b: CardProps) {
  return render(
    <PageSaveProvider>
      <Card {...a} />
      <Card {...b} />
    </PageSaveProvider>,
  )
}

const type = (id: string, value: string): void => {
  fireEvent.change(screen.getByLabelText(id), { target: { value } })
}
const saveButton = () => screen.queryByRole('button', { name: /^save$/i })

describe('PageSaveProvider', () => {
  it('shows no bar while every card is clean, and one bar when any card is dirty', () => {
    page({ id: 'a', save: vi.fn() }, { id: 'b', save: vi.fn() })
    expect(saveButton()).toBeNull()
    type('a', 'x')
    expect(screen.getAllByRole('button', { name: /^save$/i })).toHaveLength(1)
    expect(screen.getByText('1 unsaved change')).toBeTruthy()
    type('b', 'y')
    expect(screen.getAllByRole('button', { name: /^save$/i })).toHaveLength(1)
    expect(screen.getByText('2 unsaved changes')).toBeTruthy()
  })

  it('one Save calls every dirty card and only the dirty ones', async () => {
    const a = vi.fn().mockResolvedValue(undefined)
    const b = vi.fn().mockResolvedValue(undefined)
    page({ id: 'a', save: a }, { id: 'b', save: b })
    type('a', 'x')
    fireEvent.click(saveButton() as HTMLElement)
    await waitFor(() => expect(saveButton()).toBeNull())
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).not.toHaveBeenCalled()

    type('a', 'x')
    type('b', 'y')
    fireEvent.click(saveButton() as HTMLElement)
    await waitFor(() => expect(saveButton()).toBeNull())
    expect(a).toHaveBeenCalledTimes(2)
    expect(b).toHaveBeenCalledTimes(1)
  })

  it('one failure is named and keeps its draft; the other card stays saved', async () => {
    const a = vi.fn().mockRejectedValue(new Error('hub said no'))
    const b = vi.fn().mockResolvedValue(undefined)
    page({ id: 'a', save: a }, { id: 'b', save: b })
    type('a', 'x')
    type('b', 'y')
    fireEvent.click(saveButton() as HTMLElement)
    const alert = await screen.findByTestId('page-save-failures')
    expect(alert.textContent).toContain('Card a: hub said no')
    expect(alert.textContent).not.toContain('Card b')
    expect(b).toHaveBeenCalledTimes(1)
    expect((screen.getByLabelText('b') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('a') as HTMLInputElement).value).toBe('x')
    // The saved card reports itself clean in an effect: wait for the count to follow.
    await waitFor(() => expect(screen.getByText('1 unsaved change')).toBeTruthy())

    // Retrying saves only what is still dirty: the saved card is not written again.
    a.mockResolvedValue(undefined)
    fireEvent.click(saveButton() as HTMLElement)
    await waitFor(() => expect(saveButton()).toBeNull())
    expect(a).toHaveBeenCalledTimes(2)
    expect(b).toHaveBeenCalledTimes(1)
  })

  it('a card problem blocks the whole save and is shown in the bar', () => {
    const a = vi.fn()
    const b = vi.fn()
    page({ id: 'a', save: a, problem: 'Pick the light sensor to save.' }, { id: 'b', save: b })
    type('a', 'x')
    type('b', 'y')
    expect(screen.getByText('Pick the light sensor to save.')).toBeTruthy()
    const save = saveButton() as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.click(save)
    expect(a).not.toHaveBeenCalled()
    expect(b).not.toHaveBeenCalled()
  })

  it('Discard resets every card', () => {
    page({ id: 'a', save: vi.fn() }, { id: 'b', save: vi.fn() })
    type('a', 'x')
    type('b', 'y')
    fireEvent.click(screen.getByRole('button', { name: /discard/i }))
    expect((screen.getByLabelText('a') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('b') as HTMLInputElement).value).toBe('')
    expect(saveButton()).toBeNull()
  })

  it('a card outside a provider is not hosted', () => {
    render(<Card id="solo" save={vi.fn()} />)
    expect(screen.getByTestId('hosted-solo').textContent).toBe('false')
  })
})
