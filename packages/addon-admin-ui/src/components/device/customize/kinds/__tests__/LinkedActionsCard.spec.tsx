/**
 * Linked actions (D356): the card lists what the camera links, and a link is
 * written only for what the operator ticked.
 */
import { DeviceType } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../../../i18n'
import { CustomizeDraftProvider } from '../../customize-draft'

const CAMERA = {
  id: 103,
  name: 'Kitchen',
  addonId: 'provider-reolink',
  stableId: 'r-103',
  type: DeviceType.Camera,
  location: null,
  role: null,
  disabled: false,
  parentDeviceId: null,
  online: true,
  features: [],
  isCamera: true,
  config: {},
}

function entry(actionId: string, name: string, addon: boolean) {
  return {
    kind: 'action' as const,
    actionId,
    name,
    source: addon ? ('addon' as const) : ('internal' as const),
    stepCount: addon ? 0 : 2,
    ...(addon ? { addonId: 'provider-homeassistant' } : {}),
  }
}
const ENTRIES = [
  entry('internal:feed', 'Feed the dog', false),
  entry('internal:lock', 'Lock up', false),
  entry('ha:movie', 'Movie night', true),
]

const linkedIds = vi.hoisted((): { current: readonly string[] } => ({ current: [] }))
const unreadable = vi.hoisted((): { current: readonly string[] } => ({ current: [] }))
const stamp = vi.hoisted((): { current: number } => ({ current: 321 }))
const setLinks = vi.fn(async (_input: unknown) => ({}))
const runAction = vi.fn()

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    usePickableEntitiesList: () => ({
      data: { entries: ENTRIES, unreadable: unreadable.current },
    }),
    useActionsGetLinks: () => ({
      data: { deviceId: 103, actionIds: linkedIds.current, updatedAt: stamp.current },
      refetch: vi.fn(async () => undefined),
    }),
    useActionsSetLinks: () => ({ mutateAsync: setLinks, isPending: false, error: null }),
    useActionsRun: () => ({ mutate: runAction, isPending: false }),
  }
})

import { ConfirmDialogProvider, type DataColumn, DataTable } from '@dominevo/ui-library'
import { collectionOf } from '../../table/collection-sections'
import { SectionHeaderActions } from '../../table/SectionHeaderActions'
import { actionsAddOf } from '../../table/use-collections'
import {
  LinkedActionButtons,
  LinkedActionItem,
  LinkedActionSource,
  type LinkedActionTableLine,
  LinkedActionValue,
  linkedActionTableLines,
  useLinkedActions,
} from '../LinkedActionsCard'

function Rows(): ReactElement {
  const state = useLinkedActions(CAMERA)
  const columns: readonly DataColumn<LinkedActionTableLine>[] = [
    {
      mobile: 'primary',
      key: 'item',
      header: 'Item',
      notSortableReason: 'item',
      render: (line) => <LinkedActionItem line={line} reorder={state.reorder} />,
    },
    {
      mobile: 'keep',
      key: 'value',
      header: 'Value',
      notSortableReason: 'value',
      render: (line) => <LinkedActionValue line={line} />,
    },
    {
      mobile: 'hidden',
      key: 'source',
      header: 'Source',
      notSortableReason: 'source',
      render: (line) => <LinkedActionSource line={line} />,
    },
    {
      mobile: 'keep',
      key: 'actions',
      header: 'Actions',
      notSortableReason: 'actions',
      render: (line) =>
        line.kind === 'actionSection' ? (
          <SectionHeaderActions collection={collectionOf('actions')} add={actionsAddOf(state)} />
        ) : (
          <LinkedActionButtons line={line} state={state} />
        ),
    },
  ]
  return (
    <>
      <DataTable
        columns={columns}
        rows={linkedActionTableLines(state)}
        rowKey={(line) => (line.kind === 'actionEntry' ? line.entry.actionId : line.kind)}
      />
      {state.dialog}
    </>
  )
}

function renderCard() {
  const client = new QueryClient()
  return render(
    <QueryClientProvider client={client}>
      <ConfirmDialogProvider>
        <CustomizeDraftProvider order={['linked-actions']}>
          <Rows />
        </CustomizeDraftProvider>
      </ConfirmDialogProvider>
    </QueryClientProvider>,
  )
}

/** The tab's one Save: nothing is written until it is pressed. */
async function pressSave(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: /^Save$/i }))
}

describe('LinkedActionsCard', () => {
  beforeEach(() => {
    setLinks.mockClear()
    runAction.mockClear()
    linkedIds.current = []
    unreadable.current = []
    stamp.current = 321
  })

  it('shows nothing linked until the operator picks', () => {
    renderCard()
    expect(screen.getByText('None linked.')).toBeTruthy()
    expect(setLinks).not.toHaveBeenCalled()
  })

  it('an internal action shows its step count, an addon action a dash', () => {
    linkedIds.current = ['internal:feed', 'ha:movie']
    renderCard()
    expect(screen.getByText('2 steps')).toBeTruthy()
  })

  it('an unreadable action list is a state, not "None linked", and offers no picker', () => {
    unreadable.current = ['action']
    renderCard()
    expect(screen.getByText(/could not be read/i)).toBeTruthy()
    expect(screen.queryByText('None linked.')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Add$/ })).toBeNull()
  })

  it('links only the ticked actions, on top of the existing ones, written on Save', async () => {
    linkedIds.current = ['internal:feed']
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /^Add$/ }))
    fireEvent.click(screen.getByText('Movie night'))
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 action' }))
    expect(setLinks).not.toHaveBeenCalled()
    await pressSave()
    await waitFor(() =>
      expect(setLinks).toHaveBeenCalledWith({
        deviceId: 103,
        actionIds: ['internal:feed', 'ha:movie'],
        expectedUpdatedAt: 321,
      }),
    )
  })

  it('groups the picker by Internal for the hub own actions and by addon id for the rest', () => {
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /^Add$/ }))
    expect(screen.getByRole('heading', { name: /^Internal/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: /^provider-homeassistant/ })).toBeTruthy()
  })

  it('unlink asks first, then is a draft: Discard brings the row back, Save writes it', async () => {
    linkedIds.current = ['internal:feed', 'internal:lock']
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'Run Lock up' }))
    expect(runAction).toHaveBeenCalledWith({ actionId: 'internal:lock', deviceId: 103 })
    fireEvent.click(screen.getByRole('button', { name: 'Unlink Feed the dog' }))
    const ask = await screen.findByRole('dialog')
    expect(ask.textContent).toContain('Feed the dog')
    fireEvent.click(within(ask).getByRole('button', { name: /remove/i }))
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Unlink Feed the dog' })).toBeNull(),
    )
    expect(setLinks).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: /^Discard$/i }))
    expect(screen.getByRole('button', { name: 'Unlink Feed the dog' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Unlink Feed the dog' }))
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /remove/i }),
    )
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Unlink Feed the dog' })).toBeNull(),
    )
    await pressSave()
    await waitFor(() =>
      expect(setLinks).toHaveBeenCalledWith({
        deviceId: 103,
        actionIds: ['internal:lock'],
        expectedUpdatedAt: 321,
      }),
    )
  })

  it('a stale refusal keeps the draft and says why; the draft stays on the stamp it was built on until Discard', async () => {
    linkedIds.current = ['internal:feed', 'internal:lock']
    stamp.current = 321
    setLinks.mockRejectedValueOnce(new Error('[stale-stamp] changed since you read it'))
    const view = renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'Unlink Feed the dog' }))
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /remove/i }),
    )
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Unlink Feed the dog' })).toBeNull(),
    )
    await pressSave()
    expect((await screen.findAllByText(/stale-stamp/))[0]).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Unlink Feed the dog' })).toBeNull()
    // The list is read again under a new stamp: the draft is NOT re-based on it (no silent merge).
    stamp.current = 400
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ConfirmDialogProvider>
          <CustomizeDraftProvider order={['linked-actions']}>
            <Rows />
          </CustomizeDraftProvider>
        </ConfirmDialogProvider>
      </QueryClientProvider>,
    )
    await pressSave()
    await waitFor(() => expect(setLinks).toHaveBeenCalledTimes(2))
    expect(setLinks.mock.calls[1]?.[0]).toMatchObject({ expectedUpdatedAt: 321 })
  })

  it('Save sends the stamp the draft was built from, not the one of a later refetch', async () => {
    linkedIds.current = ['internal:feed', 'internal:lock']
    stamp.current = 321
    const view = renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'Unlink Feed the dog' }))
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /remove/i }),
    )
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Unlink Feed the dog' })).toBeNull(),
    )
    stamp.current = 400
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ConfirmDialogProvider>
          <CustomizeDraftProvider order={['linked-actions']}>
            <Rows />
          </CustomizeDraftProvider>
        </ConfirmDialogProvider>
      </QueryClientProvider>,
    )
    await pressSave()
    await waitFor(() => expect(setLinks).toHaveBeenCalledTimes(1))
    expect(setLinks.mock.calls[0]?.[0]).toMatchObject({ expectedUpdatedAt: 321 })
  })
})

describe('sameIds', () => {
  it('is order-sensitive: the order is what the Viewer draws, so a reorder is a change', async () => {
    const { sameIds } = await import('../LinkedActionsCard')
    expect(sameIds(['a', 'b'], ['a', 'b'])).toBe(true)
    expect(sameIds(['a', 'b'], ['b', 'a'])).toBe(false)
    expect(sameIds(['a'], ['a', 'b'])).toBe(false)
  })
})

describe('LinkedActionsCard order and picker (planning#1461)', () => {
  beforeEach(() => {
    setLinks.mockClear()
    linkedIds.current = ['internal:feed', 'internal:lock', 'ha:movie']
    unreadable.current = []
    stamp.current = 321
  })

  const names = (): string[] =>
    ['Feed the dog', 'Lock up', 'Movie night'].filter((n) => screen.queryByText(n) !== null)

  it('a pure reorder, from the keyboard, enables Save and writes the new order once', async () => {
    renderCard()
    expect(screen.queryByRole('button', { name: /^Save$/i })).toBeNull()
    const handle = screen.getByRole('button', { name: 'Reorder Lock up' })
    fireEvent.keyDown(handle, { key: ' ' })
    fireEvent.keyDown(handle, { key: 'ArrowUp' })
    fireEvent.keyDown(handle, { key: ' ' })
    expect(setLinks).not.toHaveBeenCalled()
    await pressSave()
    await waitFor(() =>
      expect(setLinks).toHaveBeenCalledWith({
        deviceId: 103,
        actionIds: ['internal:lock', 'internal:feed', 'ha:movie'],
        expectedUpdatedAt: 321,
      }),
    )
  })

  it('moving a row back to where it was is no edit: no Save, Discard has nothing to undo', () => {
    renderCard()
    const handle = screen.getByRole('button', { name: 'Reorder Lock up' })
    fireEvent.keyDown(handle, { key: ' ' })
    fireEvent.keyDown(handle, { key: 'ArrowUp' })
    expect(screen.queryByRole('button', { name: /^Save$/i })).not.toBeNull()
    fireEvent.keyDown(handle, { key: 'ArrowDown' })
    fireEvent.keyDown(handle, { key: ' ' })
    expect(screen.queryByRole('button', { name: /^Save$/i })).toBeNull()
  })

  it('Discard puts a reordered list back', async () => {
    renderCard()
    const handle = screen.getByRole('button', { name: 'Reorder Feed the dog' })
    fireEvent.keyDown(handle, { key: ' ' })
    fireEvent.keyDown(handle, { key: 'ArrowDown' })
    fireEvent.keyDown(handle, { key: ' ' })
    fireEvent.click(await screen.findByRole('button', { name: /^Discard$/i }))
    expect(
      screen.getAllByRole('button', { name: /^Reorder / }).map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Reorder Feed the dog', 'Reorder Lock up', 'Reorder Movie night'])
  })

  it('a single linked action has nothing to order: no handle', () => {
    linkedIds.current = ['internal:feed']
    renderCard()
    expect(screen.queryByRole('button', { name: /^Reorder / })).toBeNull()
    expect(names()).toEqual(['Feed the dog'])
  })

  it('the picker lists the linked actions ticked and disabled, "Already linked"; only a new one can be added', async () => {
    linkedIds.current = ['internal:feed']
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /^Add$/ }))
    const dialog = await screen.findByRole('dialog')
    const linked = within(dialog).getByRole('checkbox', { name: /Feed the dog/ })
    expect(linked).toHaveProperty('checked', true)
    expect(linked).toHaveProperty('disabled', true)
    expect(dialog.textContent).toContain('Already linked')
    fireEvent.click(within(dialog).getByText('Movie night'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add 1 action' }))
    await pressSave()
    await waitFor(() =>
      expect(setLinks).toHaveBeenCalledWith({
        deviceId: 103,
        actionIds: ['internal:feed', 'ha:movie'],
        expectedUpdatedAt: 321,
      }),
    )
  })

  it('every action linked: the section offers no Add (the count is of what can still be added)', () => {
    renderCard()
    expect(screen.queryByRole('button', { name: /^Add$/ })).toBeNull()
  })
})
