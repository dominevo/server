// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import type { AppRulesState } from '@dominevo/viewer-kit'
import { fakeHost, type HubAnswer } from './host-stubs/fake-host.js'
import { setKitAppRules } from './host-stubs/viewer-kit.js'
import {
  at,
  EVENING,
  fakeRules,
  kindOf,
  ME,
  MY_PHONES,
  readyState,
  ruleOf,
  summaryOf,
  type FakeRules,
} from './media-notify-fixture.js'
import { mountScreen } from './mount.js'

const ready = kindOf('ready')
const tomorrow = summaryOf('tomorrow')
const week = summaryOf('week', [0])
const KINDS = [ready, tomorrow, week]
const MORNING = 9 * 60
const first = (): AppRulesState =>
  readyState(
    KINDS,
    KINDS.map((kind) => ruleOf(kind)),
  )

let hub: FakeRules = fakeRules(first())
let Screen: typeof import('../MediaSettingsScreen.js')['MediaSettingsScreen']
beforeAll(async () => {
  // The screen reads the kit once, when it is loaded.
  setKitAppRules(() => hub.useRules())
  Screen = (await import('../MediaSettingsScreen.js')).MediaSettingsScreen
})
afterEach(cleanup)

type View = ReturnType<typeof mountScreen>
const PHONES: HubAnswer = [{ deviceId: 7 }, { deviceId: 8 }]
function openTab(
  state: AppRulesState,
  more: { readonly isAdmin?: boolean; readonly phones?: HubAnswer } = {},
): View {
  hub = fakeRules(state)
  const view = mountScreen(
    createElement(Screen),
    { 'auth.me': { id: ME }, 'personalDeviceApp.listMine': more.phones ?? PHONES },
    (host) => {
      host.isAdmin = more.isAdmin ?? false
    },
  )
  fireEvent.click(view.getByRole('tab', { name: 'Notifications' }))
  return view
}
const switchOf = (view: View, kindId: string): HTMLElement =>
  view.getByRole('switch', { name: `Label ${kindId}` })
const isOn = (view: View, kindId: string): boolean =>
  switchOf(view, kindId).getAttribute('aria-checked') === 'true'
const phonesRead = (view: View): Promise<void> =>
  waitFor(() => expect(view.getByTestId('media-notify-where').textContent).not.toContain('…'))

describe('who sees what', () => {
  const tabs = (view: View): readonly (string | null)[] =>
    view.getAllByRole('tab').map((tab) => tab.textContent)

  it('everybody has it, second after You', () => {
    expect(tabs(openTab(first()))).toEqual(['You', 'Notifications'])
    cleanup()
    expect(tabs(openTab(first(), { isAdmin: true }))).toEqual([
      'You',
      'Notifications',
      'Library',
      'Services',
      'People',
    ])
  })

  it('an administrator sees the kinds they are offered, and still only their own rules', async () => {
    const problems = kindOf('problems')
    const theirs = ruleOf(ready, { id: 'ready:u2', ownerUserId: 'u2', enabled: true, rev: 4 })
    const view = openTab(
      readyState(
        [...KINDS, problems],
        [theirs, ...[...KINDS, problems].map((kind) => ruleOf(kind))],
      ),
      { isAdmin: true },
    )
    expect(await view.findAllByRole('switch', { name: /Label/ })).toHaveLength(4)
    expect(isOn(view, 'ready')).toBe(false)
  })
})

describe('the choices', () => {
  it('at first everything is off, at the declared hour, to all my phones', async () => {
    const view = openTab(first())
    await phonesRead(view)
    expect(KINDS.map(({ kindId }) => isOn(view, kindId))).toEqual([false, false, false])
    expect(view.getByTestId('media-notify-hour').textContent).toContain('19:00')
    expect(view.getByTestId('media-notify-where').textContent).toContain('All my phones')
    expect(view.getByText('They are only for you.')).toBeTruthy()
    expect(hub.calls).toEqual([])
  })

  it('switching one on makes the rule with my phones, not with those of others', async () => {
    const view = openTab(first())
    fireEvent.click(switchOf(view, 'ready'))
    expect(isOn(view, 'ready')).toBe(true)
    await waitFor(() => expect(hub.rule('ready')?.enabled).toBe(true))
    expect(hub.rule('ready')?.config['targetIds']).toEqual(MY_PHONES)
  })

  it('on and off again at once is two changes, the second on what the first left', async () => {
    const view = openTab(first())
    await phonesRead(view)
    fireEvent.click(switchOf(view, 'ready'))
    fireEvent.click(switchOf(view, 'ready'))
    await waitFor(() =>
      expect(hub.calls.map(({ method }) => method)).toEqual(['save', 'setEnabled']),
    )
    expect(hub.rule('ready')?.enabled).toBe(false)
    expect(isOn(view, 'ready')).toBe(false)
    expect(fakeHost.notices).toEqual([])
  })

  it('a rule that is there is shown as it is, and only switched', async () => {
    const own = ruleOf(week, {
      enabled: true,
      rev: 2,
      config: { targetIds: [MY_PHONES[0]], when: at(MORNING, [0]) },
    })
    const view = openTab(readyState(KINDS, [ruleOf(ready), ruleOf(tomorrow), own]))
    await phonesRead(view)
    expect(isOn(view, 'week')).toBe(true)
    expect(view.getByTestId('media-notify-hour').textContent).toContain('09:00')
    expect(view.getByTestId('media-notify-where').textContent).toContain('Phone one')
    fireEvent.click(switchOf(view, 'week'))
    await waitFor(() =>
      expect(hub.calls).toEqual([{ method: 'setEnabled', kindId: 'week', enabled: false }]),
    )
  })

  it('different hours are told, and change only when one is picked here', async () => {
    const saved = (kind: typeof week, minute: number) =>
      ruleOf(kind, {
        rev: 1,
        enabled: true,
        config: { targetIds: MY_PHONES, when: at(minute, [0]) },
      })
    const view = openTab(
      readyState(KINDS, [ruleOf(ready), saved(tomorrow, MORNING), saved(week, EVENING)]),
    )
    await phonesRead(view)
    const hour = view.getByTestId('media-notify-hour')
    expect(hour.textContent).toContain('Different')
    expect(hour.textContent).toContain('Label tomorrow 09:00 · Label week 19:00')
    expect(hub.calls).toEqual([])
    fireEvent.click(hour)
    fireEvent.click(view.getByRole('option', { name: '20:00' }))
    await waitFor(() => expect(hub.calls).toHaveLength(2))
    expect(hub.rule('tomorrow')?.config['when']).toEqual(at(20 * 60, [0]))
    expect(hub.rule('week')?.config['when']).toEqual(at(20 * 60, [0]))
  })

  it('the phones are saved once, when the list closes', async () => {
    const own = ruleOf(ready, { enabled: true, rev: 1, config: { targetIds: MY_PHONES } })
    const view = openTab(readyState(KINDS, [own, ruleOf(tomorrow), ruleOf(week)]))
    await phonesRead(view)
    fireEvent.click(view.getByTestId('media-notify-where'))
    const list = within(view.getByTestId('media-notify-where-list'))
    expect(list.queryByText('Phone of somebody else')).toBeNull()
    fireEvent.click(list.getByRole('option', { name: 'Phone two' }))
    expect(hub.calls).toEqual([])
    fireEvent.click(list.getByText('Close list'))
    await waitFor(() => expect(hub.rule('ready')?.config['targetIds']).toEqual([MY_PHONES[0]]))
    expect(hub.calls).toHaveLength(1)
  })

  it('the sheet of a row saves what it changes, and does not switch it on', async () => {
    const view = openTab(first())
    await phonesRead(view)
    expect(view.queryByTestId('media-notify-ready-open')).toBeNull()
    fireEvent.click(view.getByTestId('media-notify-week-open'))
    fireEvent.click(view.getByText('Save sheet'))
    await waitFor(() => expect(view.queryByTestId('rule-form')).toBeNull())
    expect(hub.rule('week')).toMatchObject({
      enabled: false,
      config: { extra: 14, targetIds: MY_PHONES },
    })
  })
})

describe('what does not work is said', () => {
  it('one that is on and goes nowhere', async () => {
    const view = openTab(first(), { phones: [] })
    await phonesRead(view)
    expect(view.getByTestId('media-notify-where').textContent).toContain('No phone')
    fireEvent.click(switchOf(view, 'ready'))
    expect(await view.findByTestId('media-notify-ready-nobody')).toBeTruthy()
    expect(isOn(view, 'ready')).toBe(true)
  })

  it('one that is on and whose only phone is switched off', async () => {
    const [phone] = MY_PHONES
    const own = ruleOf(ready, {
      enabled: true,
      rev: 1,
      config: { targetIds: [phone] },
      knownTargets: [{ id: phone, label: 'Phone one', enabled: false }],
    })
    const view = openTab(readyState([ready], [own]))
    expect(await view.findByTestId('media-notify-ready-nobody')).toBeTruthy()
  })

  it('phones that cannot be read: nothing is switched on towards nowhere', async () => {
    const view = openTab(first(), {
      phones: () => {
        throw new Error('no')
      },
    })
    fireEvent.click(switchOf(view, 'ready'))
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    expect(fakeHost.notices[0]?.title).toContain('was not switched on')
    expect(isOn(view, 'ready')).toBe(false)
    expect(hub.calls).toEqual([])
  })

  it('a save that fails puts the switch back', async () => {
    const view = openTab(first())
    await phonesRead(view)
    hub.refuse('ready', { kind: 'no-answer' })
    fireEvent.click(switchOf(view, 'ready'))
    expect(isOn(view, 'ready')).toBe(true)
    await waitFor(() => expect(isOn(view, 'ready')).toBe(false))
    expect(fakeHost.notices[0]).toMatchObject({
      title: 'Not saved: Label ready',
      message: 'The server did not answer. Check what you see before trying again.',
    })
  })

  it('of several, the one that failed is named and the others are saved', async () => {
    const view = openTab(first())
    await phonesRead(view)
    hub.refuse('tomorrow', { kind: 'refused', reason: 'other', code: 'x', message: 'Not today.' })
    fireEvent.click(view.getByTestId('media-notify-hour'))
    fireEvent.click(view.getByRole('option', { name: '20:00' }))
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    expect(fakeHost.notices[0]).toMatchObject({
      title: 'Not saved: Label tomorrow',
      message: 'Not today.',
    })
    expect(hub.rule('week')?.rev).toBe(1)
  })

  it('a read that failed is never a page of switches that are off', () => {
    const view = openTab({ status: 'failed' })
    expect(view.queryAllByRole('switch', { name: /Label/ })).toEqual([])
    fireEvent.click(within(view.getByTestId('media-notify-failed')).getByText('Retry'))
    expect(hub.retries()).toBe(1)
  })

  it('a rule that was left out of the answer has no switch, and can be asked again', () => {
    const view = openTab(readyState(KINDS, [ruleOf(ready), ruleOf(week)], { status: 'partial' }))
    expect(view.queryByRole('switch', { name: 'Label tomorrow' })).toBeNull()
    expect(view.getByTestId('media-notify-tomorrow').textContent).toContain('could not be read')
    fireEvent.click(view.getByTestId('media-notify-retry'))
    expect(hub.retries()).toBe(1)
  })
})
