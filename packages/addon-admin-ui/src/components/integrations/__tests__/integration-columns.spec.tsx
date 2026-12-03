/**
 * integration-columns — the generic `DataColumn<Integration>[]` that
 * drives the `/integrations` list (`IntegrationList`, a `DataTable`).
 *
 * These render tests assert each column cell produces the integration-row
 * content: ProviderIcon + name + addonId, device count, and status badge —
 * plus the expand chevron wired to the toggle handler. There is no per-row
 * Settings button: the whole row is clickable (the page wires navigation via
 * the table's `onRowClick`), and the chevron `stopPropagation`s.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { DataTableRowApi } from '@dominevo/ui-library'
import { buildIntegrationColumns, type Integration } from '../integration-columns'

const ROW_API: DataTableRowApi<Integration> = {
  destructive: async () => false,
}

const integration: Integration = {
  id: 'int_1',
  addonId: 'provider-reolink',
  name: 'Reolink',
  enabled: true,
  status: 'running',
  deviceCount: 3,
}

function findColumn(columns: ReturnType<typeof buildIntegrationColumns>, key: string) {
  const col = columns.find((c) => c.key === key)
  if (!col) throw new Error(`column "${key}" not found`)
  return col
}

describe('buildIntegrationColumns', () => {
  it('name cell renders the integration name + addonId and an expand toggle', () => {
    const onToggleExpand = vi.fn()
    const columns = buildIntegrationColumns({
      isExpanded: () => false,
      onToggleExpand,
    })
    render(<>{findColumn(columns, 'name').render(integration, 0, ROW_API)}</>)

    expect(screen.getByText('Reolink')).toBeTruthy()
    expect(screen.getByText('provider-reolink')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /expand/i }))
    expect(onToggleExpand).toHaveBeenCalledWith('provider-reolink')
  })

  it('name cell shows a collapse affordance when expanded', () => {
    const columns = buildIntegrationColumns({
      isExpanded: () => true,
      onToggleExpand: vi.fn(),
    })
    render(<>{findColumn(columns, 'name').render(integration, 0, ROW_API)}</>)
    expect(screen.getByRole('button', { name: /collapse/i })).toBeTruthy()
  })

  it('devices cell renders the pluralized device count', () => {
    const columns = buildIntegrationColumns({
      isExpanded: () => false,
      onToggleExpand: vi.fn(),
    })
    render(<>{findColumn(columns, 'devices').render(integration, 0, ROW_API)}</>)
    expect(screen.getByText('3 devices')).toBeTruthy()

    render(
      <>{findColumn(columns, 'devices').render({ ...integration, deviceCount: 1 }, 0, ROW_API)}</>,
    )
    expect(screen.getByText('1 device')).toBeTruthy()
  })

  it('status cell renders the status badge', () => {
    const columns = buildIntegrationColumns({
      isExpanded: () => false,
      onToggleExpand: vi.fn(),
    })
    render(<>{findColumn(columns, 'status').render(integration, 0, ROW_API)}</>)
    expect(screen.getByText('Running')).toBeTruthy()
  })

  it('has no actions/settings column (row click navigates instead)', () => {
    const columns = buildIntegrationColumns({
      isExpanded: () => false,
      onToggleExpand: vi.fn(),
    })
    expect(columns.find((c) => c.key === 'actions')).toBeUndefined()
    expect(columns.map((c) => c.key)).toEqual(['name', 'devices', 'status'])
  })
})
