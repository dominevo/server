// @vitest-environment jsdom
/**
 * The Intercom page of the bundle, mounted over a fake host (`host-stubs/fake-host`): the viewer's own screen, state by
 * state. Not set up, checking, not available here, a list that did not answer, nobody to call, the rows with their
 * hold-to-talk controls, the talking view, a refusal and this device's switches. The walkie's engine is the host's; what
 * is pinned here is what the page asks of it and what it draws for each answer.
 */
import { act, cleanup, fireEvent, type RenderResult, render, within } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import IntercomApp from '../index.js'
import { ENGLISH, host, resetHost, setWalkie, target } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

const text = (key: string): string => ENGLISH[key] ?? key
const mount = (): RenderResult =>
  render(createElement(IntercomApp, { appId: 'intercom', initialPath: '/' }))
/** The host's engine moves while the page is mounted. */
const change = (patch: Parameters<typeof setWalkie>[0]): void => void act(() => setWalkie(patch))
const disabled = (el: HTMLElement): boolean => el.closest('[aria-disabled="true"]') !== null

const kitchen = target('device:1', 'Kitchen', { ownerName: 'Sam' })
const living = target('device:2', 'Living room')
const family = target('group:1', 'Family')
const answered = (
  groups = [family],
  devices = [kitchen, living],
): Parameters<typeof setWalkie>[0] => ({ targets: { status: 'answered', groups, devices } })

beforeEach(resetHost)
afterEach(cleanup)

describe('the page around the body', () => {
  it('has the app title in the toolbar', () => {
    setWalkie(answered())
    expect(mount().getByTestId('toolbar').textContent).toBe('Intercom')
  })

  it('has no talking view while idle', () => {
    setWalkie(answered())
    expect(mount().queryByTestId('intercom-talking')).toBeNull()
  })
})

describe('not set up, checking, not available', () => {
  it('a phone that is not a personal device says so and opens the host setup screen', () => {
    setWalkie({ registration: 'missing' })
    const view = mount()
    expect(view.getByTestId('intercom-not-set-up').textContent).toContain(
      text('v2.intercom.notSetUpTitle'),
    )
    expect(view.queryByTestId('intercom-talk-device:1')).toBeNull()
    fireEvent.click(view.getByTestId('intercom-not-set-up-action'))
    expect(host.hostScreens).toEqual(['personal-device-setup'])
  })

  it('checks while the support is read, and while the registration or the list is', () => {
    for (const patch of [
      { support: { status: 'checking' } },
      { registration: 'pending' },
      { targets: { status: 'pending' } },
    ] as const) {
      setWalkie(patch)
      const view = mount()
      expect(view.getByTestId('intercom-checking').textContent).toContain(
        text('v2.intercom.checking'),
      )
      expect(view.queryByTestId('intercom-unsupported')).toBeNull()
      cleanup()
    }
  })

  it('is not available on a web, a binary without the module and a build that left it off, with one sentence', () => {
    for (const why of ['web', 'no-native-module', 'switched-off'] as const) {
      setWalkie({
        support: { status: 'unsupported', why },
        registration: 'pending',
        targets: { status: 'pending' },
      })
      const view = mount()
      const body = view.getByTestId('intercom-unsupported')
      expect(body.textContent).toContain(text('v2.intercom.unsupportedTitle'))
      expect(body.textContent).toContain(text('v2.intercom.unsupportedBody'))
      cleanup()
    }
  })
})

describe('a list that did not answer', () => {
  it('is an error with Retry that reads again, never "nobody to call"', () => {
    setWalkie({ targets: { status: 'unanswered' } })
    const view = mount()
    const body = view.getByTestId('intercom-unanswered')
    expect(body.getAttribute('data-tone')).toBe('danger')
    expect(body.textContent).toContain(text('v2.intercom.unansweredTitle'))
    expect(view.queryByTestId('intercom-empty')).toBeNull()
    fireEvent.click(view.getByTestId('intercom-unanswered-action'))
    expect(host.calls).toEqual(['refresh'])
  })
})

describe('the list', () => {
  it("says nobody is there yet for an answer that came back empty, and still offers this device's switches", () => {
    setWalkie(answered([], []))
    const view = mount()
    expect(view.getByTestId('intercom-empty').textContent).toContain(text('v2.intercom.emptyTitle'))
    expect(view.getByTestId('intercom-dnd')).not.toBeNull()
    expect(view.queryByText(text('v2.intercom.groupsTitle'))).toBeNull()
    expect(view.queryByText(text('v2.intercom.devicesTitle'))).toBeNull()
  })

  it('shows groups and devices under their own headings, each row with its own control', () => {
    setWalkie(answered())
    const view = mount()
    expect(view.getByText(text('v2.intercom.groupsTitle'))).not.toBeNull()
    expect(view.getByText(text('v2.intercom.devicesTitle'))).not.toBeNull()
    for (const key of ['group:1', 'device:1', 'device:2']) {
      expect(view.getByTestId(`intercom-row-${key}`)).not.toBeNull()
      expect(view.getByTestId(`intercom-talk-${key}`)).not.toBeNull()
    }
    expect(view.queryByTestId('intercom-empty')).toBeNull()
  })

  it('leaves out the heading of a list with no rows', () => {
    setWalkie(answered([], [kitchen]))
    const view = mount()
    expect(view.queryByText(text('v2.intercom.groupsTitle'))).toBeNull()
    expect(view.getByText(text('v2.intercom.devicesTitle'))).not.toBeNull()
  })

  it('names the line under a row: a household call, an owner, a reason', () => {
    setWalkie(
      answered(
        [family],
        [
          kitchen,
          target('device:3', 'Hall', { state: 'dnd' }),
          target('device:4', 'Garage', { state: 'unreachable' }),
          living,
        ],
      ),
    )
    const view = mount()
    const description = (key: string): string | null =>
      view.getByTestId(`intercom-row-${key}`).querySelector('[data-part="description"]')
        ?.textContent ?? null
    expect(description('group:1')).toBe(text('v2.intercom.members'))
    expect(description('device:1')).toBe('Sam')
    expect(description('device:3')).toBe(text('v2.intercom.dnd'))
    expect(description('device:4')).toBe(text('v2.intercom.unreachable'))
    expect(description('device:2')).toBeNull()
  })

  it('draws a group, a device and a device in do-not-disturb with their own glyph', () => {
    setWalkie(answered([family], [kitchen, target('device:3', 'Hall', { state: 'dnd' })]))
    const view = mount()
    const glyph = (key: string): string | null =>
      view.getByTestId(`intercom-row-${key}`).getAttribute('data-icon')
    expect(glyph('group:1')).toBe('users')
    expect(glyph('device:1')).toBe('radio')
    expect(glyph('device:3')).toBe('bell-off')
  })

  it('cannot talk to a device in do-not-disturb or one that is not reachable', () => {
    setWalkie(
      answered(
        [],
        [
          kitchen,
          target('device:3', 'Hall', { state: 'dnd', talkable: false }),
          target('device:4', 'Garage', { state: 'unreachable', talkable: false }),
        ],
      ),
    )
    const view = mount()
    expect(disabled(view.getByTestId('intercom-talk-device:1'))).toBe(false)
    expect(disabled(view.getByTestId('intercom-talk-device:3'))).toBe(true)
    expect(disabled(view.getByTestId('intercom-talk-device:4'))).toBe(true)
    fireEvent.mouseDown(view.getByTestId('intercom-talk-device:3'))
    expect(host.calls).toEqual([])
  })

  it('labels each control with what it does and who it is for', () => {
    setWalkie(answered([], [kitchen]))
    expect(mount().getByTestId('intercom-talk-device:1').getAttribute('aria-label')).toBe(
      `${text('v2.intercom.holdToTalk')}: Kitchen`,
    )
  })
})

describe('hold to talk', () => {
  it('asks for the floor when the finger goes down and gives it back when it lifts', () => {
    setWalkie(answered())
    const view = mount()
    fireEvent.mouseDown(view.getByTestId('intercom-talk-device:1'))
    fireEvent.mouseUp(view.getByTestId('intercom-talk-device:1'))
    expect(host.calls).toEqual(['press:device:1', 'release'])
  })

  it('presses a group by its key too', () => {
    setWalkie(answered())
    fireEvent.mouseDown(mount().getByTestId('intercom-talk-group:1'))
    expect(host.calls).toEqual(['press:group:1'])
  })

  it('shows who is being called while the floor is asked for, then how to stop', () => {
    setWalkie({ ...answered(), talk: { phase: 'starting', target: kitchen } })
    const view = mount()
    const overlay = view.getByTestId('intercom-talking')
    expect(overlay.textContent).toContain('Talking to Kitchen')
    expect(overlay.textContent).toContain(text('v2.intercom.starting'))
    change({ ...answered(), talk: { phase: 'talking', target: kitchen } })
    expect(view.getByTestId('intercom-talking').textContent).toContain(
      text('v2.intercom.releaseToStop'),
    )
    expect(view.getByTestId('intercom-talking').textContent).not.toContain(
      text('v2.intercom.starting'),
    )
  })

  it('while one row holds the floor every other control rests, and the holder stays live to be released', () => {
    setWalkie({ ...answered(), talk: { phase: 'talking', target: kitchen } })
    const view = mount()
    expect(disabled(view.getByTestId('intercom-talk-device:1'))).toBe(false)
    expect(disabled(view.getByTestId('intercom-talk-device:2'))).toBe(true)
    expect(disabled(view.getByTestId('intercom-talk-group:1'))).toBe(true)
    fireEvent.mouseDown(view.getByTestId('intercom-talk-device:2'))
    expect(host.calls).toEqual([])
    fireEvent.mouseUp(view.getByTestId('intercom-talk-device:1'))
    expect(host.calls).toEqual(['release'])
  })

  it('drops the talking view when the floor is gone', () => {
    setWalkie({ ...answered(), talk: { phase: 'talking', target: kitchen } })
    const view = mount()
    change(answered())
    expect(view.queryByTestId('intercom-talking')).toBeNull()
    expect(disabled(view.getByTestId('intercom-talk-device:2'))).toBe(false)
  })
})

describe('a refusal', () => {
  it('is a danger row naming who was busy, above the list, dismissed by pressing it', () => {
    setWalkie({ ...answered(), talk: { phase: 'refused', target: kitchen } })
    const view = mount()
    const row = view.getByTestId('intercom-refused')
    expect(row.getAttribute('data-danger')).toBe('true')
    expect(row.textContent).toContain(text('v2.intercom.refusedTitle'))
    expect(row.textContent).toContain('Kitchen is busy or cannot be reached right now.')
    expect(view.queryByTestId('intercom-talking')).toBeNull()
    fireEvent.click(within(row).getByRole('button'))
    expect(host.calls).toEqual(['dismiss'])
  })

  it('leaves every control live, so a new press clears it', () => {
    setWalkie({ ...answered(), talk: { phase: 'refused', target: kitchen } })
    const view = mount()
    expect(disabled(view.getByTestId('intercom-talk-device:2'))).toBe(false)
    fireEvent.mouseDown(view.getByTestId('intercom-talk-device:2'))
    expect(host.calls).toEqual(['press:device:2'])
  })

  it('has none while idle', () => {
    setWalkie(answered())
    expect(mount().queryByTestId('intercom-refused')).toBeNull()
  })
})

describe('this device', () => {
  it('writes the do-not-disturb switch the other way round', () => {
    setWalkie({ ...answered(), doNotDisturb: false })
    fireEvent.click(mount().getByTestId('intercom-dnd'))
    expect(host.calls).toEqual(['dnd:true'])
    cleanup()
    host.calls = []
    setWalkie({ ...answered(), doNotDisturb: true })
    fireEvent.click(mount().getByTestId('intercom-dnd'))
    expect(host.calls).toEqual(['dnd:false'])
  })

  it('says whether it can be called', () => {
    setWalkie({ ...answered(), canBeCalled: true })
    const view = mount()
    expect(
      view.getByTestId('intercom-called').querySelector('[data-part="value"]')?.textContent,
    ).toBe(text('v2.intercom.calledYes'))
    change({ ...answered(), canBeCalled: false })
    expect(
      view.getByTestId('intercom-called').querySelector('[data-part="value"]')?.textContent,
    ).toBe(text('v2.intercom.calledNo'))
  })

  it('ends with the line that says how a call reaches this phone', () => {
    setWalkie(answered())
    expect(mount().getByText(text('v2.intercom.systemHint'))).not.toBeNull()
  })
})
