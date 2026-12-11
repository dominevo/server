// @vitest-environment jsdom
import type { AutomationRunTrace } from '@dominevo/types'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../../../i18n'
import { TriggerHistory } from '../TriggerHistory'

interface TracesQuery {
  readonly data:
    | { readonly traces: readonly AutomationRunTrace[]; readonly lastError: null }
    | undefined
  readonly error: Error | null
}

const query = vi.hoisted(() => ({ current: undefined as unknown, options: undefined as unknown }))

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useCoreBlocksGetTraces: (_input: unknown, options: unknown) => {
    query.options = options
    return query.current
  },
}))

function answer(value: TracesQuery): void {
  query.current = value
}

function ran(runId: string, deviceId: number, lastAt: number): AutomationRunTrace {
  return {
    runId,
    outcome: 'ran',
    startedAt: lastAt - 100,
    endedAt: lastAt,
    lastAt,
    trigger: {
      kind: 'device-fired',
      outcome: 'pass',
      reason: 'fired',
      vars: { deviceId, eventType: 'PRESS_SHORT', sourceId: 'channel 2' },
    },
    conditions: [],
    steps: [],
    repeat: 1,
  }
}

describe('TriggerHistory', () => {
  beforeEach(() => {
    query.current = undefined
  })

  it('shows a skeleton while the traces have not answered, and neither "never" nor "unknown"', () => {
    answer({ data: undefined, error: null })
    const { container } = render(<TriggerHistory blockId="b" sourceDeviceId={7} />)
    expect(
      container.querySelector('[class*="animate-pulse"], [data-slot="skeleton"]'),
    ).not.toBeNull()
    expect(screen.queryByTestId('trigger-history-never')).toBeNull()
    expect(screen.queryByText(/could not be read/i)).toBeNull()
  })

  it('says unknown, not never, when the read failed', () => {
    answer({ data: undefined, error: new Error('boom') })
    render(<TriggerHistory blockId="b" sourceDeviceId={7} />)
    expect(screen.getByText(/could not be read/i)).toBeTruthy()
    expect(screen.queryByTestId('trigger-history-never')).toBeNull()
  })

  it('says never fired when the read answered with no activation', () => {
    answer({ data: { traces: [], lastError: null }, error: null })
    render(<TriggerHistory blockId="b" sourceDeviceId={7} />)
    expect(screen.getByTestId('trigger-history-never')).toBeTruthy()
  })

  it('shows the last activation with its badge and opens the list', () => {
    answer({ data: { traces: [ran('a', 7, Date.now() - 60_000)], lastError: null }, error: null })
    render(<TriggerHistory blockId="b" sourceDeviceId={7} />)
    expect(screen.getByTestId('trigger-history-open').textContent).toMatch(/Last:/)
    expect(screen.getByText('OK')).toBeTruthy()
    fireEvent.click(screen.getByTestId('trigger-history-open'))
    expect(screen.getByText('PRESS_SHORT · channel 2')).toBeTruthy()
  })

  it('keeps the read fresh so a window refocus does not refetch every row', () => {
    answer({ data: { traces: [], lastError: null }, error: null })
    render(<TriggerHistory blockId="b" sourceDeviceId={7} />)
    expect(query.options).toMatchObject({ staleTime: 30_000 })
  })

  it('polls every 5 s while the dialog is open and not at all while it is closed', () => {
    answer({ data: { traces: [ran('a', 7, Date.now() - 60_000)], lastError: null }, error: null })
    render(<TriggerHistory blockId="b" sourceDeviceId={7} />)
    expect((query.options as { refetchInterval: unknown }).refetchInterval).toBe(false)
    fireEvent.click(screen.getByTestId('trigger-history-open'))
    expect((query.options as { refetchInterval: unknown }).refetchInterval).toBe(5000)
  })
})
