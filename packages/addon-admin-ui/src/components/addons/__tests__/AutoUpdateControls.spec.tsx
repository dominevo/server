/**
 * The two auto-update surfaces save through an explicit Save: the hub-wide
 * dialog (channel + check interval) and the per-addon selector (Save/Discard).
 */
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const applyChannel = vi.fn().mockResolvedValue(undefined)
const setSettings = vi.fn().mockResolvedValue(undefined)
const setAddonChannel = vi.fn()
let savedAddonChannel: string | undefined = 'inherit'

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    Dialog: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    DialogContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    DialogHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
    DialogBody: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    DialogFooter: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    // The library Select is a custom listbox; a native one keeps the spec on behaviour.
    Select: ({
      children,
      wrapperClassName: _w,
      ...rest
    }: { children: ReactNode; wrapperClassName?: string } & Record<string, unknown>) => (
      <select {...rest}>{children}</select>
    ),
    useAddonsGetAutoUpdateSettings: () => ({
      data: { channel: 'off', updateCheckIntervalSeconds: 21600 },
    }),
    useAddonsApplyAutoUpdateToAll: () => ({ mutateAsync: applyChannel, isPending: false }),
    useAddonsSetAutoUpdateSettings: () => ({ mutateAsync: setSettings, isPending: false }),
    useAddonsGetAddonAutoUpdate: () => ({ data: savedAddonChannel }),
    useAddonsSetAddonAutoUpdate: () => ({ mutate: setAddonChannel, isPending: false }),
  }
})

vi.mock('@tanstack/react-query', async () => {
  const actual =
    await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query')
  return { ...actual, useQueryClient: () => ({ invalidateQueries: vi.fn() }) }
})

import { AddonAutoUpdateSelector } from '../AddonAutoUpdateSelector'
import { AutoUpdateDialog } from '../AutoUpdateDialog'

beforeEach(() => {
  applyChannel.mockClear()
  setSettings.mockClear()
  setAddonChannel.mockClear()
  savedAddonChannel = 'inherit'
})

describe('AutoUpdateDialog', () => {
  it('Save is disabled until something changed, then applies the channel and closes', async () => {
    const onOpenChange = vi.fn()
    render(<AutoUpdateDialog open onOpenChange={onOpenChange} />)
    const save = screen.getByRole('button', { name: /save/i })
    expect(save).toBeDisabled()
    fireEvent.change(screen.getAllByRole('combobox')[0] as HTMLElement, {
      target: { value: 'beta' },
    })
    expect(save).toBeEnabled()
    expect(applyChannel).not.toHaveBeenCalled()
    fireEvent.click(save)
    await vi.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(applyChannel).toHaveBeenCalledWith({ channel: 'beta' })
    expect(setSettings).not.toHaveBeenCalled()
  })

  it('a changed check interval is saved with the channel', async () => {
    const onOpenChange = vi.fn()
    render(<AutoUpdateDialog open onOpenChange={onOpenChange} />)
    fireEvent.change(screen.getAllByRole('combobox')[1] as HTMLElement, {
      target: { value: '3600' },
    })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await vi.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(setSettings).toHaveBeenCalledWith({ channel: 'off', updateCheckIntervalSeconds: 3600 })
  })
})

describe('AddonAutoUpdateSelector', () => {
  it('shows Save and Discard only for a changed draft, and nothing is written before Save', () => {
    render(<AddonAutoUpdateSelector addonId="a" />)
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull()
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'beta' } })
    expect(setAddonChannel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    expect(setAddonChannel).toHaveBeenCalledWith({ addonId: 'a', channel: 'beta' })
  })

  it('Discard restores the saved channel without writing', () => {
    render(<AddonAutoUpdateSelector addonId="a" />)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'off' } })
    fireEvent.click(screen.getByRole('button', { name: /discard/i }))
    expect(setAddonChannel).not.toHaveBeenCalled()
    expect(screen.getByRole('combobox')).toHaveValue('inherit')
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull()
  })
})
