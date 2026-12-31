/**
 * Automations tab: a row click opens the quick modal, and only its Open button
 * goes to the editor.
 */
import type { CoreBlock } from '@dominevo/types'
import { ConfirmDialogProvider, type LocalToast, subscribeToasts } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'

const BLOCK: CoreBlock = {
  id: 'feed',
  name: 'Feed the dog',
  code: 'const AUTOMATION_RECIPE = {}\nexport default 1\n',
  enabled: true,
  createdAt: 1,
  updatedAt: 1,
  createdBy: 'u',
  status: 'running',
  lastChangedAt: 1,
}

// An earlier text whose step names what a newer one cannot reach.
const OLD: CoreBlock = {
  ...BLOCK,
  id: 'lawn',
  name: 'Water the lawn',
  code: `const AUTOMATION_RECIPE = ${JSON.stringify({
    when: { kind: 'manual' },
    actions: [{ kind: 'code', code: "await readField(7, 'switch', 'on')" }],
  })} as const\nexport default 1\n`,
}

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useSystem: () => ({
    trpcClient: {
      coreBlocks: {
        list: { query: () => Promise.resolve({ blocks: [BLOCK, OLD] }) },
        update: { mutate: vi.fn() },
        create: { mutate: vi.fn() },
        setEnabled: { mutate: vi.fn() },
        delete: { mutate: vi.fn() },
        runNow: {
          mutate: () =>
            Promise.resolve({
              status: 'refused',
              reason: 'not-running',
              detail: 'the shared automation host does not answer',
            }),
        },
      },
    },
  }),
  useTemplateCreate: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCoreBlocksSetEnabled: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  useCoreBlocksGetTraces: () => ({ data: { traces: [], lastError: null }, error: null }),
}))
vi.mock('../automation/AutomationEditor', () => ({
  AutomationEditor: () => <div data-testid="automation-editor" />,
}))

vi.mock('../templates/NewAutomationChooser', () => ({ NewAutomationChooser: () => null }))

import { AutomationsTab } from '../AutomationsTab'

function renderTab(): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/automations?tab=automations']}>
        <ConfirmDialogProvider>
          <AutomationsTab onOpenScripts={vi.fn()} />
        </ConfirmDialogProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// The open automation lives in the page's address, which outlives a test.
beforeEach(() => window.history.replaceState(null, '', '/'))

describe('AutomationsTab row click', () => {
  it('opens the quick modal, not the editor; Open goes to the editor', async () => {
    renderTab()
    await waitFor(() => expect(screen.getByText('Feed the dog')).toBeTruthy())
    fireEvent.click(screen.getByText('Feed the dog'))
    expect(screen.getByTestId('build-quick-modal')).toBeTruthy()
    expect(screen.queryByTestId('automation-editor')).toBeNull()
    fireEvent.click(screen.getByTestId('quick-modal-open'))
    await waitFor(() => expect(screen.getByTestId('automation-editor')).toBeTruthy())
  })

  it('a rename that cannot write the code again says so, with the reason', async () => {
    const toasts: LocalToast[] = []
    const stop = subscribeToasts((toast) => toasts.push(toast))
    renderTab()
    await waitFor(() => expect(screen.getByText('Feed the dog')).toBeTruthy())
    fireEvent.click(screen.getByText('Feed the dog'))
    const name = screen.getByTestId('quick-modal-name')
    fireEvent.change(name, { target: { value: 'Feed the cat' } })
    fireEvent.blur(name)
    fireEvent.keyDown(name, { key: 'Enter' })
    await waitFor(() => expect(toasts).toHaveLength(1))
    stop()
    expect(toasts[0]).toMatchObject({ severity: 'warning', title: 'Renamed, code not updated' })
    expect(toasts[0]?.message).toContain('Feed the cat keeps the code it had')
  })

  it('a rename that keeps an earlier text says what that costs: it follows no replaced or removed device', async () => {
    const toasts: LocalToast[] = []
    const stop = subscribeToasts((toast) => toasts.push(toast))
    renderTab()
    await waitFor(() => expect(screen.getByText('Water the lawn')).toBeTruthy())
    fireEvent.click(screen.getByText('Water the lawn'))
    const name = screen.getByTestId('quick-modal-name')
    fireEvent.change(name, { target: { value: 'Water the roses' } })
    fireEvent.blur(name)
    await waitFor(() => expect(toasts).toHaveLength(1))
    stop()
    expect(toasts[0]?.message).toContain('step 1 (Run code)')
    expect(toasts[0]?.message).toContain('readField')
    expect(toasts[0]?.message).toContain('will not follow a device that is replaced or removed')
  })
})

describe('AutomationsTab run by hand', () => {
  it('a refusal says why the automation is not running, when that is known', async () => {
    const toasts: LocalToast[] = []
    const stop = subscribeToasts((toast) => toasts.push(toast))
    renderTab()
    await waitFor(() => expect(screen.getByText('Feed the dog')).toBeTruthy())
    const [menu] = screen.getAllByTitle('More actions')
    if (menu === undefined) throw new Error('setup: no row menu')
    fireEvent.click(menu)
    fireEvent.click(await screen.findByText('Run now'))
    fireEvent.click(await screen.findByRole('button', { name: 'Run now' }))
    await waitFor(() => expect(toasts).toHaveLength(1))
    stop()
    expect(toasts[0]?.message).toContain('is not running yet')
    expect(toasts[0]?.message).toContain('the shared automation host does not answer')
  })
})
