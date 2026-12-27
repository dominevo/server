// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import type { AppRulesState } from '@dominevo/viewer-kit'
import { fakeHost, type HubAnswer } from './host-stubs/fake-host.js'
import { setKitAppRules } from './host-stubs/viewer-kit.js'
import {
  adminKindOf,
  at,
  EVENING,
  fakeRules,
  kindOf,
  ME,
  MY_PHONES,
  readyState,
  ruleOf,
  summaryOf,
  TARGETS,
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
  setKitAppRules((options) => hub.useRules(options))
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

describe('what a change must not touch', () => {
  const [one, two] = MY_PHONES
  const PHONES_THROW = (): never => {
    throw new Error('no')
  }
  const sheetSaves = (view: View, kindId: string): void => {
    fireEvent.click(view.getByTestId(`media-notify-${kindId}-open`))
    fireEvent.click(view.getByText('Save sheet'))
  }
  const pickHour = (view: View, name: string): void => {
    fireEvent.click(view.getByTestId('media-notify-hour'))
    fireEvent.click(view.getByRole('option', { name }))
  }
  const tick = (view: View, name: string): void => {
    fireEvent.click(view.getByTestId('media-notify-where'))
    const list = within(view.getByTestId('media-notify-where-list'))
    fireEvent.click(list.getByRole('option', { name }))
    fireEvent.click(list.getByText('Close list'))
  }

  it('only my own rules are asked for, an administrator too', () => {
    openTab(first(), { isAdmin: true })
    expect(hub.asked()).toEqual({ addonId: 'media-library', scope: 'mine' })
  })

  it('a new hour or new phones switch nothing on or off', async () => {
    const saved = (kind: typeof week, enabled: boolean) =>
      ruleOf(kind, { rev: 1, enabled, config: { targetIds: [one], when: at(EVENING, [0]) } })
    const view = openTab(
      readyState(KINDS, [ruleOf(ready), saved(tomorrow, true), saved(week, false)]),
    )
    await phonesRead(view)
    pickHour(view, '20:00')
    await waitFor(() => expect(hub.calls).toHaveLength(2))
    tick(view, 'Phone two')
    await waitFor(() => expect(hub.calls).toHaveLength(4))
    expect(hub.rule('tomorrow')).toMatchObject({ enabled: true, config: { targetIds: [one, two] } })
    expect(hub.rule('week')).toMatchObject({ enabled: false, config: { targetIds: [one, two] } })
  })

  it('a new hour before any other choice switches nothing on, and gives the first phones', async () => {
    const view = openTab(first())
    await phonesRead(view)
    pickHour(view, '20:00')
    await waitFor(() => expect(hub.calls).toHaveLength(2))
    for (const kindId of ['tomorrow', 'week'])
      expect(hub.rule(kindId)).toMatchObject({ enabled: false, config: { targetIds: MY_PHONES } })
  })

  it('a rule that a "stop this series" made does not mean that I chose no phone', async () => {
    const stopped = ruleOf(ready, { rev: 1, config: { exceptTitles: ['a'] } })
    const view = openTab(readyState(KINDS, [stopped, ruleOf(tomorrow), ruleOf(week)]))
    await phonesRead(view)
    expect(view.getByTestId('media-notify-where').textContent).toContain('All my phones')
    fireEvent.click(switchOf(view, 'week'))
    await waitFor(() => expect(hub.rule('week')?.enabled).toBe(true))
    expect(hub.rule('week')?.config['targetIds']).toEqual(MY_PHONES)
  })

  it('one switched on while the others go to different phones goes to all of mine', async () => {
    const sending = (kind: typeof week, id: string) =>
      ruleOf(kind, { rev: 1, enabled: true, config: { targetIds: [id] } })
    const view = openTab(
      readyState(KINDS, [ruleOf(ready), sending(tomorrow, one), sending(week, two)]),
    )
    await phonesRead(view)
    fireEvent.click(switchOf(view, 'ready'))
    await waitFor(() => expect(hub.rule('ready')?.enabled).toBe(true))
    expect(hub.rule('ready')?.config['targetIds']).toEqual(MY_PHONES)
  })

  it('a tick keeps the destinations the list does not offer, and drops the ones that are gone', async () => {
    const own = ruleOf(ready, {
      enabled: true,
      rev: 1,
      config: { targetIds: [one, 'given-1', 'gone-1'] },
      knownTargets: [
        { id: one, label: 'Phone one', enabled: true },
        { id: 'given-1', label: 'Given', enabled: true },
      ],
    })
    const view = openTab(readyState([ready], [own]))
    await phonesRead(view)
    tick(view, 'Phone two')
    await waitFor(() => expect(hub.calls).toHaveLength(1))
    expect(hub.rule('ready')?.config['targetIds']).toEqual([one, two, 'given-1'])
  })

  it('without the word of the hub about them nothing is called gone', async () => {
    const own = ruleOf(ready, { enabled: true, rev: 1, config: { targetIds: [one, 'given-1'] } })
    const view = openTab(readyState([ready], [own]))
    await phonesRead(view)
    tick(view, 'Phone one')
    await waitFor(() => expect(hub.rule('ready')?.config['targetIds']).toEqual(['given-1']))
  })

  it('a sheet saved while its switch is on its way undoes nothing, and waits for its turn', async () => {
    const view = openTab(first())
    await phonesRead(view)
    fireEvent.click(view.getByTestId('media-notify-week-open'))
    fireEvent.click(switchOf(view, 'week'))
    fireEvent.click(view.getByText('Save sheet'))
    await waitFor(() => expect(hub.rule('week')?.rev).toBe(2))
    expect(hub.rule('week')).toMatchObject({
      enabled: true,
      config: { extra: 14, targetIds: MY_PHONES },
    })
    expect(fakeHost.notices).toEqual([])
  })

  it('a sheet is not saved while the phones cannot be read', async () => {
    const view = openTab(first(), { phones: PHONES_THROW })
    sheetSaves(view, 'week')
    await waitFor(() => expect(view.queryByTestId('rule-form')).toBeNull())
    expect(hub.calls).toEqual([])
  })

  it('a new hour is not saved while the phones cannot be read', async () => {
    const view = openTab(first(), { phones: PHONES_THROW })
    pickHour(view, '20:00')
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    expect(fakeHost.notices[0]?.title).toBe('The time was not changed')
    expect(hub.calls).toEqual([])
  })

  it('a rule deleted somewhere else goes back to off', async () => {
    const view = openTab(first())
    await phonesRead(view)
    fireEvent.click(switchOf(view, 'ready'))
    await waitFor(() => expect(hub.rule('ready')?.rev).toBe(1))
    await waitFor(() => expect(isOn(view, 'ready')).toBe(true))
    hub.elsewhere((rules) => rules.map((rule) => (rule.kindId === 'ready' ? ruleOf(ready) : rule)))
    await waitFor(() => expect(isOn(view, 'ready')).toBe(false))
  })

  it('a rule that cannot be changed has a switch that does nothing', () => {
    const view = openTab(readyState([ready], [ruleOf(ready, { rev: 1, readOnly: true })]))
    fireEvent.click(switchOf(view, 'ready'))
    expect(isOn(view, 'ready')).toBe(false)
    expect(hub.calls).toEqual([])
  })
})

describe('the line about who they are for', () => {
  const withAdmin = (...kindIds: readonly string[]): View => {
    const kinds = [ready, ...kindIds.map(adminKindOf)]
    return openTab(
      readyState(
        kinds,
        kinds.map((kind) => ruleOf(kind)),
      ),
      { isAdmin: true },
    )
  }

  it('says which ones only an administrator sees', () => {
    expect(
      withAdmin('a').getByText('They are only for you. Only administrators see the last one.'),
    ).toBeTruthy()
    cleanup()
    expect(
      withAdmin('a', 'b').getByText('They are only for you. Only administrators see the last two.'),
    ).toBeTruthy()
    cleanup()
    expect(
      withAdmin('a', 'b', 'c').getByText(
        'They are only for you. Only administrators see the last 3.',
      ),
    ).toBeTruthy()
  })
})

describe('what does not work is said', () => {
  it('a phone of mine that is missing from the destinations is not "no phone"', async () => {
    const [one, two] = MY_PHONES
    for (const missing of [[one, two], [two]]) {
      const targetOptions = TARGETS.filter(({ id }) => !missing.some((gone) => gone === id))
      const view = openTab(
        readyState(
          KINDS,
          KINDS.map((kind) => ruleOf(kind)),
          { targetOptions },
        ),
      )
      await phonesRead(view)
      const where = view.getByTestId('media-notify-where')
      expect(where.textContent).toContain('Not available')
      expect(where.textContent).toContain('Not all your phones could be read')
      fireEvent.click(switchOf(view, 'ready'))
      await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
      expect(fakeHost.notices[0]?.title).toContain('was not switched on')
      expect(isOn(view, 'ready')).toBe(false)
      expect(hub.calls).toEqual([])
      cleanup()
    }
  })

  it('and the person can still choose from the ones that were read', async () => {
    const [one, two] = MY_PHONES
    const view = openTab(
      readyState([ready], [ruleOf(ready)], {
        targetOptions: TARGETS.filter(({ id }) => id !== two),
      }),
    )
    await phonesRead(view)
    fireEvent.click(view.getByTestId('media-notify-where'))
    const list = within(view.getByTestId('media-notify-where-list'))
    fireEvent.click(list.getByRole('option', { name: 'Phone one' }))
    fireEvent.click(list.getByText('Close list'))
    fireEvent.click(switchOf(view, 'ready'))
    await waitFor(() => expect(hub.rule('ready')?.enabled).toBe(true))
    expect(hub.rule('ready')?.config['targetIds']).toEqual([one])
  })

  it('phones that cannot be read are told on the page, and can be asked again', async () => {
    const view = openTab(first(), {
      phones: () => {
        throw new Error('no')
      },
    })
    expect(await view.findByTestId('media-notify-incomplete')).toBeTruthy()
    fireEvent.click(view.getByTestId('media-notify-retry'))
    expect(hub.retries()).toBe(1)
  })

  it('an hour that not every notification takes names the ones that keep their own', async () => {
    const odd = { windows: [{ days: [1], startMinute: 60, endMinute: 300 }] }
    const saved = (kind: typeof week, when: Readonly<Record<string, unknown>>) =>
      ruleOf(kind, { rev: 1, enabled: true, config: { targetIds: MY_PHONES, when } })
    const view = openTab(
      readyState(KINDS, [ruleOf(ready), saved(tomorrow, odd), saved(week, at(EVENING, [0]))]),
    )
    await phonesRead(view)
    fireEvent.click(view.getByTestId('media-notify-hour'))
    fireEvent.click(view.getByRole('option', { name: '20:00' }))
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    expect(fakeHost.notices[0]).toMatchObject({
      title: 'These have times of their own: change them by tapping their row',
      message: 'Label tomorrow',
    })
    expect(hub.rule('tomorrow')?.config['when']).toEqual(odd)
  })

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
