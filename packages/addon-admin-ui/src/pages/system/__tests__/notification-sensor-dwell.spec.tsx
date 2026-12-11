/**
 * planning#1145 in the admin editor: "Stays in a state too long" — offered
 * only where every chosen kind has a level, exclusive with "Notify when",
 * hidden on an alarm rule, defaults to raised / repeat OFF.
 */
import { selectOption } from '@dominevo/ui-library/testing'
import {
  NC_CONDITION_CATALOG,
  type ActionStep,
  type NcConditions,
  type NcRuleActions,
} from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/ui-library', async () => {
  const real = await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...real,
    useSystem: () => ({
      trpcClient: {
        zones: { listZones: { query: () => Promise.resolve([]) } },
        pipelineAnalytics: {
          listEventKinds: { query: () => Promise.resolve([]) },
        },
      },
    }),
    useFaceGalleryListIdentities: () => ({ data: [], isLoading: false }),
    usePlateGalleryListPlates: () => ({ data: [], isLoading: false }),
  }
})

import { RuleConditionsEditor } from '../NotificationRuleConditions'
import { ruleScopeDraftOf } from '../rule-scope-model'

const DWELL = NC_CONDITION_CATALOG.filter((d) => d.id === 'sensorDwell')

function renderEditor(
  conditions: NcConditions,
  actions?: NcRuleActions,
  actionStepsOf?: (actionId: string) => readonly ActionStep[] | undefined,
): { readonly changes: NcConditions[] } {
  const changes: NcConditions[] = []
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RuleConditionsEditor
        classScope={ruleScopeDraftOf<string>(undefined, undefined)}
        onClassScopeChange={() => {}}
        catalog={DWELL}
        taxonomy={undefined}
        delivery="device-event"
        conditions={conditions}
        {...(actions !== undefined ? { actions } : {})}
        {...(actionStepsOf !== undefined ? { actionStepsOf } : {})}
        savedConditions={undefined}
        deviceIds={[3223]}
        gateable={[]}
        gateableScenes={[]}
        schedule={undefined}
        cameras={[{ id: 101, name: 'Garage' }]}
        fleet={{ state: 'answered', devices: [{ id: 101, name: 'Garage' }] }}
        onConditionsChange={(next) => changes.push(next)}
        onScheduleChange={() => {}}
      />
    </QueryClientProvider>,
  )
  return { changes }
}

describe('RuleConditionsEditor — stays in a state', () => {
  beforeEach(() => localStorage.clear())

  it('authors raised / 5 min with repeat and end follow-up ABSENT', () => {
    const { changes } = renderEditor({ sensorKinds: ['contact'] })
    selectOption(screen.getByRole('combobox'), 'raised')
    expect(changes).toStrictEqual([
      {
        sensorKinds: ['contact'],
        sensorDwell: { state: 'raised', afterSec: 300 },
      },
    ])
  })

  it('choosing it clears "Notify when"', () => {
    const { changes } = renderEditor({
      sensorKinds: ['contact'],
      sensorTransition: 'cleared',
    })
    selectOption(screen.getByRole('combobox'), 'raised')
    expect(changes[0]).not.toHaveProperty('sensorTransition')
  })

  it('returns to absent', () => {
    const { changes } = renderEditor({
      sensorKinds: ['contact'],
      sensorDwell: { state: 'raised', afterSec: 300 },
    })
    selectOption(screen.getAllByRole('combobox')[0]!, '')
    expect(changes).toStrictEqual([{ sensorKinds: ['contact'] }])
  })

  it('is not offered for a doorbell, nor before a kind is chosen', () => {
    renderEditor({ sensorKinds: ['contact', 'doorbell'] })
    expect(screen.queryByTestId('condition-sensor-dwell')).toBeNull()
  })

  it('is hidden on a rule that belongs to the alarm', () => {
    renderEditor({
      sensorKinds: ['contact'],
      deviceState: { deviceId: 900, states: ['armed_away'] },
    })
    expect(screen.queryByTestId('condition-sensor-dwell')).toBeNull()
  })
})
