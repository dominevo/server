// @vitest-environment jsdom
/**
 * planning#1695: the row of a lock or an alarm asks before every command, locking and arming included,
 * with the real question: neither the second of two quick presses nor a no sends anything. A panel that
 * wants a code asks for the code and nothing else.
 */
import { DeviceFeature, DeviceType } from '@dominevo/types'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { selectOption } from '../../../testing/select-option'

const h = vi.hoisted(() => ({
  slice: { state: 'locked' } as Record<string, unknown> | undefined,
  lock: vi.fn(),
  unlock: vi.fn(),
  open: vi.fn(),
  arm: vi.fn(),
  disarm: vi.fn(),
}))
vi.mock('../../../hooks/use-device-capability', () => ({
  useDeviceCapability: () => ({ cap: h, slice: h.slice, available: true, online: true }),
}))
vi.mock('../../device-card/connected/CardStateShell', () => ({ useFirstPushWait: () => true }))

import type { UseDeviceProxyTrpc } from '../../../hooks/use-device-proxy'
import { ConfirmDialogProvider } from '../../confirm-dialog'
import { stubModal } from '../../device-controls/__tests__/answer-question'
import { holdClock, settlePrompt } from '../../device-card/__tests__/settle-prompt'
import { DeviceItemActions } from '../actions'
import type { DeviceItemDevice } from '../helpers'

const trpc: UseDeviceProxyTrpc = {
  deviceManager: { getBindings: { query: () => Promise.reject(new Error('not used')) } },
}
const FLAGS = {
  showIntegrationIcon: false,
  showParentBadge: false,
  showSnapshot: false,
  showBattery: false,
  showStableId: false,
  showId: false,
  showSwitchToggle: false,
  showChildrenAccordion: false,
}
const device = (type: DeviceType, name: string): DeviceItemDevice => ({
  id: 9,
  stableId: 'st-9',
  addonId: 'provider',
  type,
  name,
  online: true,
  disabled: false,
  parentDeviceId: null,
  features: [DeviceFeature.LockOpen],
})
const LOCK = device(DeviceType.Lock, 'Front door')
const ALARM = device(DeviceType.AlarmPanel, 'House')
const panel = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  state: 'disarmed',
  availableModes: ['home', 'away'],
  codeRequired: false,
  ...over,
})

const show = (shown: DeviceItemDevice): void => {
  render(
    <ConfirmDialogProvider>
      <DeviceItemActions trpc={trpc} device={shown} flags={FLAGS} />
    </ConfirmDialogProvider>,
  )
}
const press = (button: HTMLElement): Promise<void> =>
  act(async () => {
    fireEvent.click(button)
  })
const inQuestion = (name: string): HTMLElement =>
  within(screen.getByRole('dialog')).getByRole('button', { name })
const pickMode = (value: string): void =>
  selectOption(screen.getByRole('combobox', { name: 'Alarm mode' }), value)

const sent = (): number =>
  [h.lock, h.unlock, h.open, h.arm, h.disarm].reduce((sum, fn) => sum + fn.mock.calls.length, 0)

beforeEach(() => {
  for (const fn of [h.lock, h.unlock, h.open, h.arm, h.disarm]) {
    fn.mockReset()
    fn.mockResolvedValue(undefined)
  }
  stubModal()
  holdClock()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe.each([
  ['Lock', { state: 'unlocked' }, h.lock],
  ['Unlock', { state: 'locked' }, h.unlock],
  ['Open door', { state: 'locked' }, h.open],
  ['Lock', undefined, h.lock],
  ['Unlock', undefined, h.unlock],
] as const)('%s of a lock whose state is %o', (label, slice, command) => {
  beforeEach(() => {
    h.slice = slice
    show(LOCK)
  })

  it('asks, by the name of the lock, and takes no answer from a double press', async () => {
    await press(screen.getByRole('button', { name: label }))
    expect(screen.getByRole('dialog').textContent).toContain(`Front door: ${label}?`)
    await press(inQuestion(label))
    expect(sent()).toBe(0)
    settlePrompt()
    await press(inQuestion(label))
    expect(command).toHaveBeenCalledExactlyOnceWith({})
    expect(sent()).toBe(1)
  })

  it('a no sends nothing', async () => {
    await press(screen.getByRole('button', { name: label }))
    settlePrompt()
    await press(inQuestion('Cancel'))
    expect(sent()).toBe(0)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

it('a lock that refuses says why in the question, which stays', async () => {
  h.slice = { state: 'unlocked' }
  h.lock.mockRejectedValue(new Error('The bolt is stuck'))
  show(LOCK)
  await press(screen.getByRole('button', { name: 'Lock' }))
  settlePrompt()
  await press(inQuestion('Lock'))
  expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe(
    'The bolt is stuck',
  )
})

describe('an alarm without a code', () => {
  it.each([
    ['away', panel(), 'Arm · Away', h.arm, { mode: 'away' }],
    ['', panel({ state: 'armed_away' }), 'Disarm', h.disarm, {}],
  ] as const)('asks before "%s"', async (value, slice, label, command, input) => {
    h.slice = slice
    show(ALARM)
    pickMode(value)
    expect(screen.getByRole('dialog').textContent).toContain(`House: ${label}?`)
    await press(inQuestion(label))
    expect(sent()).toBe(0)
    settlePrompt()
    await press(inQuestion(label))
    expect(command).toHaveBeenCalledExactlyOnceWith(input)
    expect(sent()).toBe(1)
  })

  it('a no sends nothing', async () => {
    h.slice = panel()
    show(ALARM)
    pickMode('home')
    await press(inQuestion('Cancel'))
    expect(sent()).toBe(0)
  })
})

describe('an alarm that wants a code, or whose state nobody knows', () => {
  const typeCode = async (): Promise<void> => {
    for (const digit of ['1', '2']) await press(screen.getByRole('button', { name: digit }))
  }

  it('takes the code and asks nothing more', async () => {
    h.slice = panel({ codeRequired: true })
    show(ALARM)
    pickMode('away')
    expect(sent()).toBe(0)
    await typeCode()
    await press(inQuestion('Arm · Away'))
    expect(h.arm).toHaveBeenCalledExactlyOnceWith({ mode: 'away', code: '12' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('without a state each of its buttons opens the pad', async () => {
    h.slice = undefined
    show(ALARM)
    await press(screen.getByRole('button', { name: 'Disarm' }))
    expect(sent()).toBe(0)
    await typeCode()
    await press(inQuestion('Disarm'))
    expect(h.disarm).toHaveBeenCalledExactlyOnceWith({ code: '12' })
  })

  it('called off, it sends nothing', async () => {
    h.slice = panel({ codeRequired: null })
    show(ALARM)
    pickMode('away')
    await press(inQuestion('Cancel'))
    expect(sent()).toBe(0)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

it('where nothing can ask, no command is offered', () => {
  h.slice = { state: 'unlocked' }
  render(<DeviceItemActions trpc={trpc} device={LOCK} flags={FLAGS} />)
  expect(screen.getByRole('button', { name: 'Lock' }).hasAttribute('disabled')).toBe(true)
})
