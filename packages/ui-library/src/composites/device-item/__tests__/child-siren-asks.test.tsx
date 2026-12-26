// @vitest-environment jsdom
/**
 * The quick switch of a siren listed under its parent asks before the siren sounds, like every
 * other control that drives it; silencing it, and any other device's switch, act at once.
 */
import { DeviceRole, DeviceType } from '@dominevo/types'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ on: false, setState: vi.fn(async () => undefined) }))
vi.mock('../../../hooks/use-device-proxy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../hooks/use-device-proxy')>()),
  useDeviceState: () => undefined,
}))
vi.mock('../../../hooks/use-device-capability', () => ({
  useDeviceCapability: () => ({
    dev: {},
    cap: { setState: h.setState },
    slice: { on: h.on },
    available: true,
  }),
}))

import type { UseDeviceProxyTrpc } from '../../../hooks/use-device-proxy'
import { ConfirmDialogProvider } from '../../confirm-dialog'
import { ChildrenAccordion } from '../children-accordion'
import type { DeviceItemDevice } from '../helpers'

afterEach(() => {
  cleanup()
  h.on = false
  h.setState.mockClear()
})

function childOf(type: DeviceType, role: DeviceRole | null): DeviceItemDevice {
  return {
    id: 7,
    stableId: 's-7',
    addonId: 'sample',
    type,
    name: 'Sample child',
    online: true,
    disabled: false,
    parentDeviceId: 1,
    role,
  }
}

const onNavigate = vi.fn()
function rows(child: DeviceItemDevice): ReactNode {
  return (
    <ChildrenAccordion
      trpc={{} as UseDeviceProxyTrpc}
      accessoryChildren={[child]}
      adoptedChildren={[]}
      onNavigate={onNavigate}
      parentName="Sample parent"
    />
  )
}
const show = (child: DeviceItemDevice): void => {
  render(<ConfirmDialogProvider>{rows(child)}</ConfirmDialogProvider>)
}
const press = (title: string): boolean => fireEvent.click(screen.getByTitle(title))

const SIRENS: readonly (readonly [string, DeviceItemDevice])[] = [
  ['a siren', childOf(DeviceType.Siren, null)],
  ['a switch with the siren role', childOf(DeviceType.Switch, DeviceRole.Siren)],
]

describe('the quick switch of a child device', () => {
  it.each(SIRENS)('%s asks, and sounds only after the yes', async (_name, child) => {
    show(child)
    press('Turn on')
    const dialog = await waitFor(() => screen.getByRole('dialog'))
    expect(h.setState).not.toHaveBeenCalled()
    const yes = [...dialog.querySelectorAll('button')].at(-1)
    if (yes === undefined) throw new Error('no confirm button')
    fireEvent.click(yes)
    await waitFor(() => expect(h.setState).toHaveBeenCalledWith({ on: true }))
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it.each(SIRENS)('%s is silenced at once', async (_name, child) => {
    h.on = true
    show(child)
    press('Turn off')
    await waitFor(() => expect(h.setState).toHaveBeenCalledWith({ on: false }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a siren cannot be sounded where nothing can ask', () => {
    render(rows(childOf(DeviceType.Siren, null)))
    press('Turn on')
    expect(h.setState).not.toHaveBeenCalled()
  })

  it('any other switch turns on at once', async () => {
    show(childOf(DeviceType.Switch, null))
    press('Turn on')
    await waitFor(() => expect(h.setState).toHaveBeenCalledWith({ on: true }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
