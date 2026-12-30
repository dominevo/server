// @vitest-environment jsdom
/**
 * The form of a device on its page: nothing is changed before the preview is confirmed, the confirm
 * carries the stamp of what was shown, and what is not known is never drawn as nothing.
 *
 * The hub is stubbed at the generated hooks; the English strings are the real ones.
 */
import type { DeviceForms, SetDeviceFormResult } from '@dominevo/types'
import { DeviceType } from '@dominevo/types'
import { QueryClient, QueryClientProvider, type UseQueryOptions } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
    /** How often the forms were read. */
    reads: number
  } => ({
    admin: true,
    read: { status: 'pending' },
    answer: () => Promise.reject(new Error('no answer set')),
    calls: [],
    reads: 0,
  }),
)

vi.mock('../../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { isAdmin: hub.admin } }),
}))

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  const { useMutation, useQuery } = await import('@tanstack/react-query')
  return {
    ...actual,
    useAddonsList: () => ({
      data: [
        { manifest: { id: 'automation-engine', name: 'Automations' } },
        { manifest: { id: 'weather-panel', name: 'Weather panel' } },
      ],
    }),
    // A real query under the real key, so that reading again and the interval are the card's own.
    useDeviceManagerGetDeviceForms: (
      input: { readonly deviceId: number },
      options: Pick<UseQueryOptions<DeviceForms | null>, 'enabled' | 'refetchInterval'>,
    ) =>
      useQuery<DeviceForms | null>({
        queryKey: [['deviceManager', 'getDeviceForms'], { input, type: 'query' }],
        queryFn: async () => {
          hub.reads += 1
          if (hub.read.status === 'pending') return await new Promise<never>(() => undefined)
          if (hub.read.status === 'error') throw new Error(hub.read.error?.message)
          return hub.read.data ?? null
        },
        retry: false,
        ...(hub.read.status === 'success' ? { initialData: hub.read.data ?? null } : {}),
        ...options,
      }),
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
  reasons: [],
  waiting: [],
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
        cause: null,
      },
    ],
    unread: ['weather-panel'],
    recorded: true,
    lost: [],
    externalIdentityChange: [],
    childDeviceId: null,
  },
  stamp: 's1',
}
const APPLIED: SetDeviceFormResult = { ...PREVIEW, status: 'applied', back: null, stamp: null }

const UNDER_WAY = { code: 'under-way' } as const
const WAITS = {
  code: 'owner-failed',
  owner: 'automation-engine',
  detail: 'the bridge is not connected',
} as const
const STAYS = {
  code: 'thing-stays',
  thing: { kind: 'device-link', owner: 'relay-bridge', refId: 'delay', label: 'Setting delay' },
  cause: { code: 'part-gone' },
} as const

/** What a check answers when nothing would be converted. */
const NOTHING: SetDeviceFormResult = { ...PREVIEW, back: null }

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
  hub.reads = 0
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open')
  }
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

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

  it('a failed read is an error, never "no forms"', async () => {
    hub.read = { status: 'error', error: { message: 'store closed' } }
    show({ features: [] })
    expect(await screen.findByText('store closed')).toBeTruthy()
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
    answered({
      ...FORMS,
      changeable: false,
      reasons: [UNDER_WAY, { code: 'part-not-created', part: 'Path lights' }],
    })
    show()
    pick('container')
    expect(hub.calls).toEqual([])
    expect(screen.getByText(/has not created “Path lights” again yet/)).toBeTruthy()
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
  it('names each thing that is lost with the part, before the operator confirms', async () => {
    const own = { owner: 'device-manager' }
    hub.answer = async () => ({
      ...PREVIEW,
      choice: 'relay-2',
      back: null,
      report: {
        deviceId: 7,
        status: 'dry-run',
        childDeviceId: 8,
        declaredType: DeviceType.Switch,
        typeMatches: null,
        refusals: [],
        repoint: null,
        unread: [],
        lost: [
          { kind: 'dashboard', owner: 'local-auth', refId: 'd1', label: 'Hall' },
          { kind: 'access', owner: 'local-auth', refId: 'u1', label: 'alice' },
          { ...own, kind: 'tag', refId: 'outside', label: 'outside' },
          { ...own, kind: 'alias', refId: 'pump', label: 'pump' },
          { ...own, kind: 'display', refId: 'display', label: 'Garden pump' },
        ],
      },
    })
    answered({ ...FORMS, current: 'container', choice: null })
    show()
    pick('relay-2')
    const lost = await screen.findByTestId('device-form-lost-things')
    expect(
      within(lost)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      expect.stringContaining('Hall · Dashboard'),
      expect.stringContaining('alice · Access of a person'),
      expect.stringContaining('outside · Tag'),
      expect.stringContaining('pump · Name in templates'),
      expect.stringContaining('Garden pump · How its values are shown'),
    ])
  })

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
      refusals: [{ code: 'device-offline' }, { code: 'owner-failed', owner: 'weather-panel' }],
    })
    show()
    pick('container')
    const reasons = await screen.findByTestId('device-form-refusals')
    expect(within(reasons).getByText(/^The device is offline/)).toBeTruthy()
    expect(within(reasons).getByText(/^Weather panel did not answer/)).toBeTruthy()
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
        refusals: [{ code: 'state-changed' }],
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

  it('a second press while the change is being made sends nothing', async () => {
    answered(FORMS)
    let finish: (result: SetDeviceFormResult) => void = () => undefined
    hub.answer = async (input) =>
      input.dryRun
        ? PREVIEW
        : await new Promise<SetDeviceFormResult>((done) => {
            finish = done
          })
    show()
    pick('container')
    await screen.findByTestId('device-form-details')
    const button = confirmButton()
    act(() => {
      button.click()
      button.click()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Changing…' }))
    await waitFor(() => expect(hub.calls.some((call) => !call.dryRun)).toBe(true))
    expect(hub.calls.filter((call) => !call.dryRun)).toHaveLength(1)
    await act(async () => finish(APPLIED))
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
        : {
            ...APPLIED,
            status: 'pending',
            refusals: [{ code: 'part-not-created', part: 'Path lights' }],
          }
    show()
    pick('container')
    await screen.findByTestId('device-form-details')
    fireEvent.click(confirmButton())
    expect(await screen.findByText(/has not created “Path lights” again yet/)).toBeTruthy()
  })
})

/** Wait for the read of the mount, then count from there. */
const settledReads = async (): Promise<number> => {
  await waitFor(() => expect(hub.reads).toBe(1))
  return hub.reads
}

describe('reading the forms again', () => {
  async function confirmed(): Promise<number> {
    show()
    pick('container')
    await screen.findByTestId('device-form-details')
    const before = hub.reads
    fireEvent.click(confirmButton())
    return before
  }

  it('after a change that was made', async () => {
    answered(FORMS)
    const before = await confirmed()
    await waitFor(() => expect(hub.reads).toBeGreaterThan(before))
  })

  it('after a refused confirm: what the hub waits for now appears', async () => {
    answered(FORMS)
    hub.answer = async (input) => {
      if (input.dryRun) return PREVIEW
      answered({ ...FORMS, waiting: [WAITS] })
      return { ...APPLIED, status: 'refused', refusals: [{ code: 'device-offline' }] }
    }
    await confirmed()
    expect(await screen.findByTestId('device-form-waiting')).toBeTruthy()
  })

  it('after a confirm nobody answered', async () => {
    answered(FORMS)
    hub.answer = async (input) =>
      input.dryRun ? PREVIEW : Promise.reject(new Error('connection closed'))
    const before = await confirmed()
    await waitFor(() => expect(hub.reads).toBeGreaterThan(before))
  })

  it('after a direct button nobody answered, which is said', async () => {
    answered({ ...FORMS, current: 'container', choice: 'relay-2' })
    hub.answer = async (input) =>
      input.dryRun ? NOTHING : Promise.reject(new Error('connection closed'))
    show()
    const before = await settledReads()
    fireEvent.click(screen.getByRole('button', { name: 'Stay with “Keep the parts separate”' }))
    expect(await screen.findByText('connection closed')).toBeTruthy()
    expect(screen.getByText(/it is not known whether it was made/)).toBeTruthy()
    await waitFor(() => expect(hub.reads).toBeGreaterThan(before))
  })

  it('a direct button whose check failed changed nothing, and says that instead', async () => {
    answered({ ...FORMS, current: 'container', choice: 'relay-2' })
    hub.answer = async () => Promise.reject(new Error('connection closed'))
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Stay with “Keep the parts separate”' }))
    expect(await screen.findByText('What would change could not be read')).toBeTruthy()
    expect(screen.queryByText(/it is not known whether it was made/)).toBeNull()
    expect(hub.calls).toHaveLength(1)
  })

  it('every 10 seconds while the hub is at work, and not after', async () => {
    vi.useFakeTimers()
    answered({ ...FORMS, waiting: [WAITS] })
    show()
    await act(() => vi.advanceTimersByTimeAsync(9_000))
    expect(hub.reads).toBe(1)
    await act(() => vi.advanceTimersByTimeAsync(1_500))
    expect(hub.reads).toBe(2)
    answered(FORMS)
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(hub.reads).toBe(3)
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(hub.reads).toBe(3)
  })

  it('"not finished yet" goes away once the forms read as settled', async () => {
    vi.useFakeTimers()
    answered(FORMS)
    hub.answer = async (input) => {
      if (input.dryRun) return PREVIEW
      answered({ ...FORMS, current: 'container', choice: 'container', changeable: false })
      return { ...APPLIED, status: 'pending', refusals: [{ code: 'part-given-back' }] }
    }
    show()
    pick('container')
    await act(() => vi.advanceTimersByTimeAsync(10))
    fireEvent.click(confirmButton())
    await act(() => vi.advanceTimersByTimeAsync(10))
    expect(screen.getByText('The change has started and is not finished yet')).toBeTruthy()
    answered({ ...FORMS, current: 'container', choice: 'container' })
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(screen.queryByText('The change has started and is not finished yet')).toBeNull()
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
        cause: { code: 'part-gone' },
      },
    ],
  }

  it('lists what was left behind with its reason, and asks again without a new pick', async () => {
    answered(LEFT)
    hub.answer = async (input) =>
      input.dryRun ? NOTHING : { ...APPLIED, status: 'refused', refusals: [STAYS] }
    show()
    const left = screen.getByTestId('device-form-left')
    expect(within(left).getByText('delay')).toBeTruthy()
    expect(within(left).getByText(/Its part does not exist any more/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try to give them back' }))
    expect(await screen.findByText(/“delay” was not given back to its part/)).toBeTruthy()
    expect(hub.calls).toEqual([
      { deviceId: 7, key: 'container', dryRun: true },
      { deviceId: 7, key: 'container', dryRun: false, stamp: 's1' },
    ])
  })

  it('says what a form that was not taken still waits for, with the choice open', () => {
    answered({ ...FORMS, waiting: [WAITS] })
    show()
    expect(screen.getByTestId('device-form-waiting').textContent).toBe(
      'Automations did not answer. (the bridge is not connected)',
    )
    expect(screen.getByTestId('device-form-choice-container').hasAttribute('disabled')).toBe(false)
  })

  it('a pick that is not in force can be looked at, or taken back', async () => {
    answered({ ...FORMS, current: 'container', choice: 'relay-2' })
    hub.answer = async (input) => {
      if (input.key === 'relay-2') return PREVIEW
      return input.dryRun ? NOTHING : APPLIED
    }
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Show the preview' }))
    await screen.findByTestId('device-form-details')
    expect(hub.calls).toEqual([{ deviceId: 7, key: 'relay-2', dryRun: true }])
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stay with “Keep the parts separate”' }))
    await waitFor(() => expect(hub.calls).toHaveLength(3))
    expect(hub.calls[1]).toEqual({ deviceId: 7, key: 'container', dryRun: true })
    expect(hub.calls[2]).toMatchObject({ key: 'container', dryRun: false, stamp: 's1' })
  })

  it('a try that would convert the device changed elsewhere opens its preview and changes nothing', async () => {
    answered(LEFT)
    hub.answer = async () => PREVIEW
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Try to give them back' }))
    expect(await screen.findByTestId('device-form-details')).toBeTruthy()
    expect(hub.calls.every((call) => call.dryRun)).toBe(true)
  })

  it('a device that changed between the check and the try shows the preview of now', async () => {
    answered(LEFT)
    hub.answer = async (input) => {
      if (!input.dryRun)
        return { ...PREVIEW, status: 'refused', refusals: [{ code: 'state-changed' }] }
      return hub.calls.length === 1 ? NOTHING : PREVIEW
    }
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Try to give them back' }))
    expect(await screen.findByTestId('device-form-details')).toBeTruthy()
    expect(hub.calls.map((call) => call.dryRun)).toEqual([true, false, true])
  })

  it('things left while the choice is automatic can be given back, and what that fixes is said', async () => {
    answered({ ...LEFT, choice: null })
    hub.answer = async (input) => (input.dryRun ? NOTHING : APPLIED)
    show()
    expect(
      screen.getByText(/also makes “Keep the parts separate” the fixed choice of/),
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try to give them back' }))
    await waitFor(() => expect(hub.calls).toHaveLength(2))
    cleanup()
    answered(LEFT)
    show()
    expect(screen.queryByText(/the fixed choice of/)).toBeNull()
  })
})
