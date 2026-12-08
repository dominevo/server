// @vitest-environment jsdom
/**
 * The Customize tab's one page-level Save / Discard (planning#1038), the bar System →
 * Settings uses (planning#1008): the dirty state of every section adds up, Save writes
 * each dirty section in the tab's order, and a refused section is named while the others
 * still save.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CustomizeDraftProvider, useDraftSection } from '../customize-draft'

afterEach(cleanup)

interface SectionProps {
  readonly id: string
  readonly label: string
  readonly save: () => Promise<string | null>
}

function Section({ id, label, save }: SectionProps) {
  const [draft, setDraft] = useState('')
  useDraftSection(id, {
    label,
    pendingCount: draft === '' ? 0 : 1,
    save: async () => {
      const reason = await save()
      if (reason === null) setDraft('')
      return reason
    },
    discard: () => setDraft(''),
  })
  return <input aria-label={id} value={draft} onChange={(e) => setDraft(e.target.value)} />
}

const type = (id: string, value: string): void => {
  fireEvent.change(screen.getByLabelText(id), { target: { value } })
}
const saveButtons = () => screen.queryAllByRole('button', { name: /^save$/i })

function tab(sections: readonly SectionProps[], order: readonly string[]) {
  return render(
    <CustomizeDraftProvider order={order}>
      {sections.map((s) => (
        <Section key={s.id} {...s} />
      ))}
    </CustomizeDraftProvider>,
  )
}

describe('Customize page-level save', () => {
  it('draws ONE bar for every section, counting the changes of all of them', () => {
    tab(
      [
        { id: 'a', label: 'Alpha', save: vi.fn() },
        { id: 'b', label: 'Beta', save: vi.fn() },
      ],
      ['a', 'b'],
    )
    expect(saveButtons()).toHaveLength(0)
    type('a', 'x')
    type('b', 'y')
    expect(saveButtons()).toHaveLength(1)
    expect(screen.getByText('2 unsaved changes')).toBeTruthy()
  })

  it('Save writes every dirty section in the tab order, and only the dirty ones', async () => {
    const calls: string[] = []
    const mk = (id: string) => async () => {
      calls.push(id)
      return null
    }
    tab(
      [
        { id: 'triggers', label: 'Triggered by', save: mk('triggers') },
        { id: 'composition', label: 'Table', save: mk('composition') },
        { id: 'owner', label: 'Owner', save: mk('owner') },
      ],
      ['composition', 'triggers', 'owner'],
    )
    type('triggers', 'x')
    type('composition', 'y')
    fireEvent.click(saveButtons()[0] as HTMLElement)
    await waitFor(() => expect(saveButtons()).toHaveLength(0))
    expect(calls).toEqual(['composition', 'triggers'])
  })

  it('a refused section is named and the others still save', async () => {
    const good = vi.fn(async () => null)
    tab(
      [
        { id: 'a', label: 'Alpha', save: async () => 'stamp is stale' },
        { id: 'b', label: 'Beta', save: good },
      ],
      ['a', 'b'],
    )
    type('a', 'x')
    type('b', 'y')
    fireEvent.click(saveButtons()[0] as HTMLElement)
    await waitFor(() => expect(good).toHaveBeenCalledTimes(1))
    expect((await screen.findByTestId('page-save-failures')).textContent).toContain(
      'Alpha: stamp is stale',
    )
    // Beta saved and is clean; Alpha keeps its draft and the bar.
    expect((screen.getByLabelText('b') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('a') as HTMLInputElement).value).toBe('x')
    expect(screen.getByText('1 unsaved change')).toBeTruthy()
  })

  it('Discard resets every section', () => {
    tab(
      [
        { id: 'a', label: 'Alpha', save: vi.fn() },
        { id: 'b', label: 'Beta', save: vi.fn() },
      ],
      ['a', 'b'],
    )
    type('a', 'x')
    type('b', 'y')
    fireEvent.click(screen.getByRole('button', { name: /discard/i }))
    expect((screen.getByLabelText('a') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('b') as HTMLInputElement).value).toBe('')
    expect(saveButtons()).toHaveLength(0)
  })

  it('a section starts only after the one before it settled (its stamp chains)', async () => {
    let releaseA: (reason: string | null) => void = () => undefined
    const a = vi.fn(
      () =>
        new Promise<string | null>((resolve) => {
          releaseA = resolve
        }),
    )
    const b = vi.fn(async () => null)
    tab(
      [
        { id: 'b', label: 'Beta', save: b },
        { id: 'a', label: 'Alpha', save: a },
      ],
      ['a', 'b'],
    )
    type('a', 'x')
    type('b', 'y')
    fireEvent.click(saveButtons()[0] as HTMLElement)
    await waitFor(() => expect(a).toHaveBeenCalledTimes(1))
    // A is still in flight: B must not have started.
    await new Promise((r) => setTimeout(r, 20))
    expect(b).not.toHaveBeenCalled()
    releaseA(null)
    await waitFor(() => expect(b).toHaveBeenCalledTimes(1))
  })

  it('a refused section does not stop its dependent: both are attempted, named and kept; the alert clears as they clean', async () => {
    const outcome = { a: 'stale stamp' as string | null, b: 'link refused' as string | null }
    const calls: string[] = []
    tab(
      [
        {
          id: 'a',
          label: 'Alpha',
          save: async () => {
            calls.push('a')
            return outcome.a
          },
        },
        {
          id: 'b',
          label: 'Beta',
          save: async () => {
            calls.push('b')
            return outcome.b
          },
        },
      ],
      ['a', 'b'],
    )
    type('a', 'x')
    type('b', 'y')
    fireEvent.click(saveButtons()[0] as HTMLElement)
    const alert = await screen.findByTestId('page-save-failures')
    expect(calls).toEqual(['a', 'b'])
    expect(alert.textContent).toContain('Alpha: stale stamp')
    expect(alert.textContent).toContain('Beta: link refused')
    expect((screen.getByLabelText('a') as HTMLInputElement).value).toBe('x')
    expect((screen.getByLabelText('b') as HTMLInputElement).value).toBe('y')
    // Alpha is fixed: only Beta stays named.
    outcome.a = null
    fireEvent.click(saveButtons()[0] as HTMLElement)
    await waitFor(() =>
      expect(screen.getByTestId('page-save-failures').textContent).not.toContain('Alpha'),
    )
    expect(screen.getByTestId('page-save-failures').textContent).toContain('Beta: link refused')
    // Beta is fixed too: the alert is gone.
    outcome.b = null
    fireEvent.click(saveButtons()[0] as HTMLElement)
    await waitFor(() => expect(screen.queryByTestId('page-save-failures')).toBeNull())
    await waitFor(() => expect(saveButtons()).toHaveLength(0))
  })
})
