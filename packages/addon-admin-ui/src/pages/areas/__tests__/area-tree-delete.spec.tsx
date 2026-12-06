/**
 * Deleting an area states what the server will move: its devices include the
 * accessories that follow a parent device by cascade, so the count comes from the
 * whole fleet, not from the top-level rows the panel lists.
 */
import type { Area } from '@dominevo/types'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import { AreaTree } from '../AreaTree'

const AREAS: readonly Area[] = [
  { id: 'casa', name: 'Casa', parentId: null },
  { id: 'piano', name: 'Piano terra', parentId: 'casa' },
]

describe('AreaTree delete', () => {
  it('counts the accessories that move with their parent device', async () => {
    const topLevel = [{ areaId: 'piano' }, { areaId: 'piano' }]
    const fleet = [...topLevel, { areaId: 'piano' }, { areaId: 'piano' }]
    render(
      <MemoryRouter>
        <ConfirmDialogProvider>
          <AreaTree
            areas={AREAS}
            devices={topLevel}
            allDevices={fleet}
            selectedId="piano"
            collapsed={new Set()}
            onToggleCollapsed={vi.fn()}
            onSelect={vi.fn()}
            onAddChild={vi.fn()}
            onEdit={vi.fn()}
            onDelete={vi.fn(async () => undefined)}
          />
        </ConfirmDialogProvider>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Piano terra' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const message = (await screen.findByText(/Delete “Piano terra”/)).textContent ?? ''
    expect(message).toContain('4 devices')
    expect(message).not.toContain('2 devices')
    expect(message).toContain('Casa')
  })
})
