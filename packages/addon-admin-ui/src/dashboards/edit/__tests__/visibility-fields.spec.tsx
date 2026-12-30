/** The tab that says when a widget shows, on a fake hub. */
import type { AutomationWhen } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tilesOf } from '../../__fixtures__/addon-widgets'
import { HOME_PAGE, widget } from '../../__fixtures__/documents'
import { render } from '../../__fixtures__/in-host'
import { createFakePort, type FakePerson } from '../../data/fake-port'
import { PageTilesContext } from '../../data/page-tiles'
import type { DashboardVerdict } from '../../data/port'
import { DashboardsPortContext } from '../../data/use-dashboards'
import { type WidgetChange, WidgetSettings } from '../WidgetSettings'

vi.mock('../../../contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'alice' } }) }))

vi.mock('../../../pages/build/automation/automation-data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../pages/build/automation/automation-data')>()),
  useAutomationDevices: () => [],
}))
vi.mock('../../../pages/build/automation/TimeIsFields', () => ({ TimeIsFields: () => null }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useLiveEvent: () => undefined,
  useTrpcClient: () => ({}),
  useMissingDeviceIds: () => [],
  DeviceValuePicker: () => null,
}))

afterEach(cleanup)

const WHEN: AutomationWhen = { kind: 'time-is', days: ['mon'] }
const PEOPLE: readonly FakePerson[] = [
  { id: 'alice', name: 'Alice', admin: true },
  { id: 'bob', name: 'Bob' },
  { id: 'carol' },
  { id: 'dave', name: 'Dave' },
]

const EMPTY_PAGE = { ...HOME_PAGE, sections: [], layouts: { desktop: { sections: [] } } }

interface Shown {
  readonly visible?: DashboardWidget['visible']
  readonly caller?: string
  readonly verdict?: DashboardVerdict
}

/** Of a dashboard of Bob, shared with Carol. */
async function openRule({ visible, caller = 'alice', verdict = 'shown' }: Shown = {}) {
  const bob = createFakePort({ caller: 'bob', people: PEOPLE, judge: () => verdict })
  const made = await bob.create({ title: 'Home', pages: [EMPTY_PAGE] })
  if (made.status !== 'saved') throw new Error(JSON.stringify(made))
  await bob.share({ id: made.dashboard.id, userId: 'carol', level: 'edit' })
  const onDone = vi.fn<(change: WidgetChange) => void>()
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DashboardsPortContext.Provider value={bob.as(caller)}>
        <PageTilesContext.Provider value={tilesOf({ status: 'gone' })}>
          <WidgetSettings
            widget={{ ...widget('tilelamp', 'device-tile', [101]), ...(visible && { visible }) }}
            name="Lamp"
            ownName="Lamp"
            pages={[]}
            size={{ w: 2, h: 1 }}
            columns={12}
            editing={{
              callerId: caller,
              dashboardId: made.dashboard.id,
              isAdmin: caller === 'alice',
              breakpoint: 'desktop',
            }}
            onDone={onDone}
            onClose={() => undefined}
          />
        </PageTilesContext.Provider>
      </DashboardsPortContext.Provider>
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByRole('tab', { name: 'When it shows' }))
  return () => {
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    return onDone.mock.lastCall?.[0].options.visible
  }
}

const tick = (name: string): boolean => fireEvent.click(screen.getByRole('checkbox', { name }))
const listed = async (first: string): Promise<readonly (string | null)[]> => {
  await screen.findByRole('checkbox', { name: first })
  const people = within(screen.getByTestId('scope-selector-list')).getAllByRole('checkbox')
  return people.map((one) => one.closest('label')?.textContent ?? one.getAttribute('aria-label'))
}

describe('the screens', () => {
  it('are stored without the ones taken off, and one always stays', async () => {
    const done = await openRule()
    tick('Phone')
    tick('Tablet')
    expect(screen.getByRole('checkbox', { name: 'Computer' })).toHaveProperty('disabled', true)
    expect(done()).toEqual({ screens: ['desktop'] })
  })
})

describe('the people', () => {
  it('are everybody on the hub for an admin', async () => {
    const done = await openRule()
    fireEvent.click(screen.getByRole('radio', { name: 'Only these' }))
    expect(await listed('Bob')).toHaveLength(PEOPLE.length)
    tick('Dave')
    expect(done()).toEqual({ people: { mode: 'only', userIds: ['dave'] } })
  })

  it('are the ones of the dashboard for the others, named even without a name', async () => {
    await openRule({ caller: 'bob' })
    fireEvent.click(screen.getByRole('radio', { name: 'Everybody except these' }))
    expect(await listed('Bob')).toHaveLength(2)
    expect(screen.getByRole('checkbox', { name: 'A person without a name' })).toBeTruthy()
  })

  it('who are not in the list stay, and are marked', async () => {
    const people = { mode: 'only' as const, userIds: ['erin'] }
    const done = await openRule({ visible: { people } })
    expect(await screen.findByText('A person not in the list')).toBeTruthy()
    expect(done()).toEqual({ people })
  })

  it('cannot be nobody: "Done" shows what is missing instead of closing', async () => {
    const done = await openRule()
    fireEvent.click(screen.getByRole('radio', { name: 'Only these' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Look' }))
    expect(done()).toBeUndefined()
    expect(screen.getByRole('tab', { name: 'When it shows' }).getAttribute('aria-selected')).toBe(
      'true',
    )
    expect(screen.getByText(/Choose at least one person/)).toBeTruthy()
  })
})

describe('the condition', () => {
  it('offers only how things are now', async () => {
    await openRule()
    fireEvent.click(screen.getByRole('switch', { name: 'Only if…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }))
    const kinds = within(await screen.findByRole('listbox')).getAllByRole('option')
    expect(kinds.map((one) => one.textContent)).toEqual([
      expect.stringMatching(/^Device value is.*right now/),
      expect.stringMatching(/^A device has a fault/),
      expect.stringMatching(/^Time is/),
      expect.stringMatching(/^Object is parked/),
    ])
    expect(kinds[0]?.textContent).not.toContain('duration')
  })

  it('is judged as it stands, and says that the widget is hidden', async () => {
    const done = await openRule({ visible: { when: WHEN }, verdict: 'hidden' })
    expect((await screen.findByRole('status')).textContent).toBe('Hidden now. Condition not true')
    fireEvent.click(screen.getByRole('switch', { name: 'Only if…' }))
    expect(screen.queryByRole('status')).toBeNull()
    expect(done()).toBeUndefined()
  })

  it('that the hub cannot check says so, and why', async () => {
    const when: AutomationWhen = { kind: 'device-fault-is', deviceId: 101, codes: [] }
    await openRule({ visible: { when }, caller: 'bob', verdict: 'unknown' })
    expect((await screen.findByRole('status')).textContent).toBe(
      'It cannot be checked now, so the widget shows. A device in the condition is no longer there, or you cannot see it.',
    )
  })

  it('that holds says nothing', async () => {
    await openRule({ visible: { when: WHEN }, verdict: 'shown' })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('is left as it is by who is not an admin', async () => {
    const done = await openRule({ visible: { when: WHEN }, caller: 'bob' })
    expect(screen.queryByRole('switch', { name: 'Only if…' })).toBeNull()
    expect(screen.getByText(/only an administrator can change/)).toBeTruthy()
    tick('Phone')
    expect(done()).toEqual({ screens: ['tablet', 'desktop'], when: WHEN })
  })
})
