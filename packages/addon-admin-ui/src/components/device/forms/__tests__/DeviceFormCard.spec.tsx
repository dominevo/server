// @vitest-environment jsdom
/**
 * The form of a device on its page: nothing is changed before the preview is confirmed, the confirm
 * carries the stamp of what was shown, and what is not known is never drawn as nothing.
 *
 * The hub is stubbed at the generated hooks; the English strings are the real ones.
 */
import type { DeviceForms, SetDeviceFormResult } from '@dominevo/types'
import { DeviceType } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../../i18n'

interface SetInput {
  readonly deviceId: number
  readonly key: string
  readonly dryRun: boolean
  readonly stamp?: string | null
}
interface FormsRead {
  readonly status: 'pending' | 'error' | 'success'
  readonly data?: DeviceForms | null
  readonly error?: { readonly message: string } | null
}

const hub = vi.hoisted(
  (): {
    admin: boolean
    read: FormsRead
    answer: (input: SetInput) => Promise<SetDeviceFormResult>
    calls: SetInput[]
  } => ({
    admin: true,
    read: { status: 'pending' },
    answer: () => Promise.reject(new Error('no answer set')),
    calls: [],
  }),
)

vi.mock('../../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { isAdmin: hub.admin } }),
}))

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  const { useMutation } = await import('@tanstack/react-query')
  return {
    ...actual,
    useAddonsList: () => ({
      data: [
        { manifest: { id: 'automation-engine', name: 'Automations' } },
        { manifest: { id: 'weather-panel', name: 'Weather panel' } },
      ],
    }),
    useDeviceManagerGetDeviceForms: () => ({ ...hub.read, refetch: async () => undefined }),
    useDeviceManagerSetDeviceForm: (options?: {
      onSuccess?: (result: SetDeviceFormResult) => void
    }) =>
      useMutation({
        mutationFn: (input: SetInput) => {
          hub.calls.push(input)
          return hub.answer(input)
        },
        ...options,
      }),
  }
})

import { PageSaveProvider, usePageSaveSection } from '../../../settings/page-save'
import { DeviceFormCard } from '../DeviceFormCard'

const FORMS: DeviceForms = {
  forms: [
    { key: 'relay-1', type: DeviceType.Light, label: 'Path lights' },
    { key: 'relay-2', type: DeviceType.Switch, label: 'Garden pump' },
    { key: 'container', type: DeviceType.Container, label: 'Container' },
  ],
  automatic: 'container',
  current: 'relay-1',
  choice: 'relay-1',
  changeable: true,
  reason: null,
  waiting: null,
  left: [],
}
const AUTOMATION = { kind: 'automation' as const, owner: 'automation-engine' }

const PREVIEW: SetDeviceFormResult = {
  status: 'dry-run',
  choice: 'container',
  refusals: [],
  report: null,
  back: {
    from: 'relay-1',
    creates: { key: 'relay-1', type: DeviceType.Light, label: 'Path lights', stableId: 'b:1' },
    moves: [{ ...AUTOMATION, refId: 'a1', label: 'Sunset', outcome: 'would-repoint', detail: '' }],
    stays: [
      {
        ...AUTOMATION,
        refId: 'a2',
        label: 'Night',
        reason: 'own',
        risk: 'may-stop',
        warning: 'it may stop working',
        detail: null,
      },
    ],
    unread: ['weather-panel could not say what names this device'],
    recorded: true,
    lost: [],
    externalIdentityChange: [],
    childDeviceId: null,
  },
  stamp: 's1',
}
const APPLIED: SetDeviceFormResult = { ...PREVIEW, status: 'applied', back: null, stamp: null }

function DirtySection(): null {
  usePageSaveSection('other', {
    label: 'Other',
    pendingCount: 1,
    save: async () => undefined,
    discard: () => undefined,
  })
  return null
}

function show(options: { features?: string[]; dirty?: boolean } = {}): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PageSaveProvider>
        {options.dirty === true && <DirtySection />}
        <DeviceFormCard
          device={{ id: 7, addonId: 'relay-bridge', features: options.features ?? ['resyncable'] }}
          deviceName="Garden board"
        />
      </PageSaveProvider>
    </QueryClientProvider>,
  )
}

const answered = (forms: DeviceForms | null): void => {
  hub.read = { status: 'success', data: forms }
}
const pick = (key: string): void => {
  fireEvent.click(screen.getByTestId(`device-form-choice-${key}`))
}
const confirmButton = (): HTMLButtonElement => screen.getByRole('button', { name: 'Change form' })

beforeEach(() => {
  hub.admin = true
  hub.read = { status: 'pending' }
  hub.answer = async (input) => (input.dryRun ? PREVIEW : APPLIED)
  hub.calls = []
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open')
  }
})
afterEach(cleanup)

describe('when the card is there', () => {
  it('not for a device that takes no other form, nor for somebody who is no administrator', () => {
    answered(null)
    show()
    expect(screen.queryByTestId('device-form-card')).toBeNull()
    cleanup()
    hub.admin = false
    answered(FORMS)
    show()
    expect(screen.queryByTestId('device-form-card')).toBeNull()
  })

  it('an answer that is not there yet is said, where the device may have forms', () => {
    show()
    expect(screen.getByTestId('device-form-pending')).toBeTruthy()
    cleanup()
    show({ features: [] })
    expect(screen.queryByTestId('device-form-card')).toBeNull()
  })

  it('a failed read is an error, never "no forms"', () => {
    hub.read = { status: 'error', error: { message: 'store closed' } }
    show({ features: [] })
    expect(screen.getByText('store closed')).toBeTruthy()
  })
})

describe('the choice', () => {
  it('marks the form in force and asks nothing of the hub by itself', () => {
    answered(FORMS)
    show()
    expect(screen.getByTestId('device-form-choice-relay-1').getAttribute('aria-checked')).toBe(
      'true',
    )
    expect(screen.getByRole('radio', { name: /Keep the parts separate/ })).toBeTruthy()
    expect(hub.calls).toEqual([])
  })

  it('is closed with the reason while a change is under way', () => {
    answered({ ...FORMS, changeable: false, reason: 'it waits for "relay-bridge"' })
    show()
    pick('container')
    expect(hub.calls).toEqual([])
    expect(screen.getByText('It waits for "relay-bridge"')).toBeTruthy()
  })

  it('is closed while the page has other changes that are not saved', () => {
    answered(FORMS)
    show({ dirty: true })
    pick('container')
    expect(hub.calls).toEqual([])
    expect(screen.getByText(/Save or discard the other changes/)).toBeTruthy()
  })
})

describe('the preview', () => {
  it('says what moves, what stays with its risk, and who could not be read; it changes nothing', async () => {
    answered(FORMS)
    show()
    pick('container')
    expect(screen.getByTestId('device-form-checking')).toBeTruthy()
    expect(confirmButton().disabled).toBe(true)
    const moves = await screen.findByTestId('device-form-to-part')
    expect(within(moves).getByText('Sunset')).toBeTruthy()
    const stays = screen.getByTestId('device-form-stays')
    expect(within(stays).getByText('Night')).toBeTruthy()
    expect(within(stays).getByText('May stop working')).toBeTruthy()
    expect(within(screen.getByTestId('device-form-unread')).getByText('Weather panel')).toBeTruthy()
    expect(screen.getByText(/gets a new identity and starts with no history/)).toBeTruthy()
    expect(hub.calls).toEqual([{ deviceId: 7, key: 'container', dryRun: true }])
  })

  it('with nothing to move does not claim so for what could not be read', async () => {
    const back = PREVIEW.back
    if (back === null) throw new Error('the preview has a way back')
    answered(FORMS)
    hub.answer = async () => ({ ...PREVIEW, back: { ...back, moves: [] } })
    show()
    pick('container')
    expect((await screen.findByTestId('device-form-nothing-moves')).textContent).toBe(
      'Nothing that could be checked has to move.',
    )
  })

  it('a refused one gives the reasons and no way to confirm', async () => {
    answered(FORMS)
    hub.answer = async () => ({
      ...PREVIEW,
      status: 'refused',
      back: null,
      refusals: ['the device is offline', 'owner-failed:weather-panel could not answer'],
    })
    show()
    pick('container')
    const reasons = await screen.findByTestId('device-form-refusals')
    expect(within(reasons).getByText('The device is offline')).toBeTruthy()
    expect(within(reasons).getByText('Weather panel did not answer')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Change form' })).toBeNull()
  })

  it('one that could not be made can be asked again', async () => {
    answered(FORMS)
    hub.answer = async () => Promise.reject(new Error('timed out'))
    show()
    pick('container')
    expect(await screen.findByText('timed out')).toBeTruthy()
    hub.answer = async () => PREVIEW
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(await screen.findByTestId('device-form-details')).toBeTruthy()
  })
})

describe('the confirm', () => {
  it('sends the stamp of the preview shown and says what came of it', async () => {
    answered(FORMS)
    show()
    pick('container')
    await screen.findByTestId('device-form-details')
    fireEvent.click(confirmButton())
    expect(await screen.findByText(/Done. The form is now “Keep the parts separate”/)).toBeTruthy()
    expect(hub.calls[1]).toEqual({ deviceId: 7, key: 'container', dryRun: false, stamp: 's1' })
    expect(screen.queryByTestId('device-form-dialog')).toBeNull()
  })

  it('an old stamp shows the plan of now, says why, and the next confirm carries its stamp', async () => {
    answered(FORMS)
    hub.answer = async (input) => {
      if (input.dryRun) return PREVIEW
      if (input.stamp === 's2') return APPLIED
      return {
        ...PREVIEW,
        status: 'refused',
        refusals: ['state-changed: the device changed since the preview, look at it again'],
        stamp: 's2',
      }
    }
    show()
    pick('container')
    await screen.findByTestId('device-form-details')
    fireEvent.click(confirmButton())
    expect(await screen.findByText('The device changed since the preview')).toBeTruthy()
    fireEvent.click(confirmButton())
    await waitFor(() => expect(screen.queryByTestId('device-form-dialog')).toBeNull())
    expect(hub.calls.map((call) => call.stamp)).toEqual([undefined, 's1', 's2'])
  })

  it('a confirm nobody answered is not called a failure, and cannot be sent again unseen', async () => {
    answered(FORMS)
    hub.answer = async (input) =>
      input.dryRun ? PREVIEW : Promise.reject(new Error('connection closed'))
    show()
    pick('container')
    await screen.findByTestId('device-form-details')
    fireEvent.click(confirmButton())
    expect(await screen.findByText(/it is not known whether it was made/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Change form' })).toBeNull()
  })

  it('a change that still waits says for what', async () => {
    answered(FORMS)
    hub.answer = async (input) =>
      input.dryRun
        ? PREVIEW
        : { ...APPLIED, status: 'pending', refusals: ['its integration has not created it yet'] }
    show()
    pick('container')
    await screen.findByTestId('device-form-details')
    fireEvent.click(confirmButton())
    expect(await screen.findByText('Its integration has not created it yet')).toBeTruthy()
  })
})

describe('after a change', () => {
  const LEFT: DeviceForms = {
    ...FORMS,
    current: 'container',
    choice: 'container',
    left: [
      {
        kind: 'device-link',
        owner: 'relay-bridge',
        refId: 'delay',
        label: 'Setting delay',
        reason: 'cannot-move',
        risk: 'may-stop',
        warning: 'words of the hub',
        detail: 'its child is gone',
      },
    ],
  }

  it('lists what was left behind with its reason, and asks again without a new pick', async () => {
    answered(LEFT)
    hub.answer = async () => ({ ...APPLIED, status: 'refused', refusals: ['delay stays here'] })
    show()
    const left = screen.getByTestId('device-form-left')
    expect(within(left).getByText('delay')).toBeTruthy()
    expect(within(left).getByText(/its child is gone/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try to give them back' }))
    expect(await screen.findByText('Delay stays here')).toBeTruthy()
    expect(hub.calls).toEqual([{ deviceId: 7, key: 'container', dryRun: false, stamp: null }])
  })

  it('says what a form that was not taken still waits for, with the choice open', () => {
    answered({ ...FORMS, waiting: 'the bridge is not connected' })
    show()
    expect(screen.getByTestId('device-form-waiting').textContent).toBe(
      'The bridge is not connected',
    )
    expect(screen.getByTestId('device-form-choice-container').hasAttribute('disabled')).toBe(false)
  })

  it('a pick that is not in force can be looked at, or taken back', async () => {
    answered({ ...FORMS, current: 'container', choice: 'relay-2' })
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Show the preview' }))
    await screen.findByTestId('device-form-details')
    expect(hub.calls).toEqual([{ deviceId: 7, key: 'relay-2', dryRun: true }])
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stay with “Keep the parts separate”' }))
    await waitFor(() => expect(hub.calls).toHaveLength(2))
    expect(hub.calls[1]).toMatchObject({ key: 'container', dryRun: false })
  })
})
