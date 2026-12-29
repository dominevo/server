// @vitest-environment jsdom
/** Who answers: picked for this chat, picked for the new ones, and said under each answer. */

import { act, cleanup, fireEvent, type RenderResult, render } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChatApp from '../index.js'
import { bump, host, reactNative, resetHost } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

let view: RenderResult
const textOf = (id: string): string | null => view.queryByTestId(id)?.textContent ?? null
const press = (id: string): void => void fireEvent.click(view.getByTestId(id))
const settle = (change: () => void): Promise<void> =>
  act(async () => {
    change()
    for (let i = 0; i < 20; i += 1) await Promise.resolve()
  })
const mount = (): Promise<void> => settle(() => void (view = render(createElement(ChatApp))))
const ask = (value: string): Promise<void> =>
  settle(() => {
    fireEvent.change(view.getByTestId('chat-input'), { target: { value } })
    press('chat-send')
  })
const picks = (): readonly (string | null)[] =>
  [...view.getByTestId('chat-pick-list').children].map(({ textContent }) => textContent)
const pick = (id: string): Promise<void> => settle(() => press(`chat-pick-${id}`))
const choices = () => host.engine.runs.map(({ input }) => input.choice?.chat)
const saves = () => host.hub.filter(({ call }) => call === 'aiAssist.setChoice')

const offer = (): void => {
  const { engine } = host
  engine.offer([
    engine.model('device', 'Questo telefono', { owner: null, reach: 'device' }),
    engine.model('m1', 'Quercia 30'),
    engine.model('m2', 'Orizzonte', { reach: 'hub-cloud', provider: 'Nuvola Esempio' }),
    engine.model('m3', 'Lince', {
      availability: { state: 'unavailable', reason: 'language-not-supported' },
    }),
  ])
}

beforeEach(() => {
  resetHost()
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('for this chat', () => {
  it('the list says where each one is, and why one cannot be picked', async () => {
    offer()
    await mount()
    expect(textOf('chat-who')).toBe('Risponde il tuo hub ›')
    press('chat-who')
    expect(picks()).toEqual([
      'AutomaticoSceglie da sé',
      'Questo telefonoNon esce dal dispositivo',
      'Quercia 30Il tuo hub',
      'OrizzonteOnline, Nuvola Esempio',
      'LinceNon parla questa lingua',
    ])
    expect(view.getByTestId('chat-pick-auto').getAttribute('aria-checked')).toBe('true')
    await pick('m3')
    expect(view.queryByTestId('chat-pick-sheet')).not.toBeNull()
    expect(textOf('chat-pick-sheet')).toContain('Vale per questa chat.')
  })

  it('the pick is on the line, goes with the question, and changes nothing for the others', async () => {
    offer()
    await mount()
    press('chat-who')
    await pick('m1')
    expect(view.queryByTestId('chat-pick-sheet')).toBeNull()
    expect(textOf('chat-who')).toBe('Risponde Quercia 30 ›')
    await ask('ciao')
    await settle(() => host.engine.finish('Ciao!'))
    expect(saves()).toEqual([])
    await settle(() => press('action-new'))
    expect(textOf('chat-who')).toBe('Risponde il tuo hub ›')
    await ask('ciao')
    expect(choices()).toEqual(['m1', 'auto'])
  })

  it('one that goes away is said, can be left, and nobody answers in its place', async () => {
    offer()
    await mount()
    press('chat-who')
    await pick('m1')
    await settle(() => {
      host.engine.offer([host.engine.model('m2', 'Orizzonte')])
      bump()
    })
    expect(textOf('chat-who')).toBe('Risponde Quercia 30 ›')
    expect(textOf('chat-unavailable')).toContain('non è disponibile')
    await ask('ciao')
    expect(host.engine.runs).toEqual([])
    press('chat-unavailable-action')
    expect(picks().at(-1)).toBe('Quercia 30Non è più disponibile')
    await pick('auto')
    expect(view.queryByTestId('chat-unavailable')).toBeNull()
  })

  it('a hub that is not reached does not make the picked model gone', async () => {
    offer()
    host.usual = { chat: 'm1', ownFirst: true }
    await mount()
    press('chat-who')
    await pick('m2')
    const { engine } = host
    await settle(() => {
      engine.offer([engine.model('device', 'Questo telefono', { owner: null, reach: 'device' })])
      engine.unlisted = { state: 'unavailable', reason: 'hub-unreachable' }
      bump()
    })
    press('chat-who')
    expect(picks().at(-1)).toBe('OrizzonteIl tuo hub non è raggiungibile')
    await settle(() => press('action-app-settings'))
    press('chat-usual-chat')
    expect(textOf('chat-usual-sheet')).toContain('Il tuo hub non è raggiungibile')
    expect(textOf('chat-usual-sheet')).not.toContain('Non è più disponibile')
  })

  it('a long list is drawn a page at a time, the picked one always', async () => {
    const { engine } = host
    engine.offer(Array.from({ length: 50 }, (_one, at) => engine.model(`n${at}`, `Modello ${at}`)))
    host.usual = { chat: 'n49', ownFirst: true }
    await mount()
    press('chat-who')
    expect(picks()).toHaveLength(21)
    expect(view.getByTestId('chat-pick-n49').getAttribute('aria-checked')).toBe('true')
    press('chat-pick-more')
    press('chat-pick-more')
    expect(picks()).toHaveLength(51)
    expect(view.queryByTestId('chat-pick-more')).toBeNull()
  })

  it('on an older viewer the line opens what it opened before', async () => {
    reactNative.Platform.OS = 'ios'
    await mount()
    press('chat-who')
    expect(host.settingsOpened).toBe(1)
    expect(view.queryByTestId('chat-pick-sheet')).toBeNull()
    expect(host.hub.map(({ call }) => call)).not.toContain('aiAssist.getChoices')
  })

  it('on an older viewer a model that is gone is told with the settings, where they lead', async () => {
    host.engine.answer = { state: 'unavailable', reason: 'model-not-available' }
    await mount()
    expect(textOf('chat-unavailable')).toContain('Nelle impostazioni puoi scegliere chi risponde.')
    expect(textOf('chat-unavailable')).not.toContain('in questa chat')
    expect(textOf('chat-unavailable-action')).toBe('Apri impostazioni')
    press('chat-unavailable-action')
    expect(host.settingsOpened).toBe(1)
  })
})

describe('for the new chats', () => {
  const settings = (): Promise<void> => settle(() => press('action-app-settings'))

  it('the hub keeps it as it is named there, and the open chat stays as it was', async () => {
    offer()
    await mount()
    await ask('ciao')
    await settle(() => host.engine.finish('Ciao!'))
    await settings()
    expect(textOf('chat-usual-chat')).toBe('Chat|Domande e casa|Automatico')
    press('chat-usual-chat')
    // The hub does not keep this device as an answer.
    expect(picks().map((words) => words?.slice(0, 6))).toEqual([
      'Automa',
      'Querci',
      'Orizzo',
      'LinceN',
    ])
    await pick('m1')
    expect(saves().map(({ input }) => input)).toEqual([{ ability: 'chat', choice: 'm1' }])
    expect(textOf('chat-usual-chat')).toBe('Chat|Domande e casa|Quercia 30')
    await settle(() => press('action-back'))
    expect(textOf('chat-who')).toBe('Risponde il tuo hub ›')
    await settle(() => press('action-new'))
    expect(textOf('chat-who')).toBe('Risponde Quercia 30 ›')
    await ask('ciao')
    expect(choices()).toEqual(['auto', 'm1'])
  })

  it('what the hub did not hear is said, still shows the one before, and is tried again', async () => {
    offer()
    await mount()
    await settings()
    press('chat-usual-chat')
    host.hubFails = true
    await pick('m1')
    expect(textOf('chat-usual-unsaved')).toContain(
      "Chat: scelta non salvata. L'hub non ha risposto.",
    )
    expect(textOf('chat-usual-chat')).toContain('Automatico')
    host.hubFails = false
    await settle(() => press('chat-usual-retry'))
    expect(view.queryByTestId('chat-usual-unsaved')).toBeNull()
    expect(textOf('chat-usual-chat')).toContain('Quercia 30')
  })

  it('one the hub does not offer now is said, and trying again is not offered', async () => {
    offer()
    host.usualSays = { status: 'refused', reason: 'model-not-available' }
    await mount()
    await settings()
    press('chat-usual-chat')
    await pick('m1')
    expect(textOf('chat-usual-unsaved')).toContain('Quel modello ora non è disponibile.')
    expect(view.queryByTestId('chat-usual-retry')).toBeNull()
  })

  it('until the hub says who, nothing of the hub answers in that place', async () => {
    offer()
    host.hubFails = true
    await mount()
    expect(view.queryByTestId('chat-who')).toBeNull()
    await ask('ciao')
    expect(host.engine.runs).toEqual([])
  })

  it('until then this device may answer, and keeps the chat it answered', async () => {
    offer()
    const { engine } = host
    engine.answer = engine.ready({}, 'device')
    host.hubFails = true
    await mount()
    expect(textOf('chat-who')).toBe('Risponde questo dispositivo ›')
    await ask('ciao')
    await settle(() => engine.finish('Ciao!'))
    await settle(() => {
      host.hubFails = false
      host.usual = { chat: 'm1', ownFirst: true }
      engine.answer = engine.ready({}, 'hub-cloud')
      bump()
    })
    expect(textOf('chat-who')).toBe('Risponde questo dispositivo ›')
    await ask('e poi?')
    await settle(() => engine.finish('Poi basta.'))
    await settle(() => press('action-new'))
    await ask('un altra')
    expect(choices()).toEqual(['device', 'device', 'm1'])
  })

  it('it is read again when the hub is there again, and not at each change of the kit', async () => {
    offer()
    const { engine } = host
    const reads = () => host.hub.filter(({ call }) => call === 'aiAssist.getChoices').length
    host.usual = { chat: 'm1', ownFirst: true }
    host.hubFails = true
    engine.answer = { state: 'unavailable', reason: 'hub-unreachable' }
    await mount()
    expect(textOf('chat-unavailable')).toContain('hub')
    expect(reads()).toBe(1)
    await settle(() => {
      host.hubFails = false
      engine.answer = engine.ready()
      bump()
    })
    expect(textOf('chat-who')).toBe('Risponde Quercia 30 ›')
    expect(reads()).toBe(2)
    await settle(bump)
    expect(reads()).toBe(2)
  })

  it('also when the hub came back before the read that failed had ended', async () => {
    offer()
    host.usual = { chat: 'm1', ownFirst: true }
    host.hubFails = true
    view = render(createElement(ChatApp))
    host.hubFails = false
    act(bump)
    await settle(() => undefined)
    expect(textOf('chat-who')).toBe('Risponde Quercia 30 ›')
  })

  it('no row where nobody can be picked', async () => {
    await mount()
    await settings()
    expect(view.queryByTestId('chat-usual')).toBeNull()
    expect(view.queryByTestId('chat-home-yes')).not.toBeNull()
  })

  it('the settings go with the person they were of', async () => {
    offer()
    await mount()
    await settings()
    await settle(() => {
      host.person = 'bruno'
      bump()
    })
    expect(view.queryByTestId('chat-settings')).toBeNull()
  })
})

describe('under an answer', () => {
  const answered = async (extra: Parameters<typeof host.engine.finish>[1]): Promise<void> => {
    offer()
    await mount()
    await ask('ciao')
    await settle(() => host.engine.finish('Ciao!', extra))
  }

  it('the model by its name and where it is, also under Automatic', async () => {
    await answered({ answeredBy: { id: 'm1', label: 'Quercia 30' } })
    expect(textOf('chat-by')).toMatch(/^Quercia 30, il tuo hub · [\d,]+ s$/)
    cleanup()
    await answered({ reach: 'hub-cloud', answeredBy: { id: 'm2', label: 'Orizzonte' } })
    expect(textOf('chat-by')).toMatch(/^Orizzonte, online, Nuvola Esempio · [\d,]+ s$/)
    expect(view.queryByTestId('chat-left-out')).toBeNull()
  })

  it.each([
    ['declined', 'Senza i dati di casa: hai scelto di non inviarli.'],
    ['nobody-asked', 'Senza i dati di casa: non è stato possibile chiedere il permesso.'],
    ['other', 'Senza i dati di casa.'],
  ] as const)('what was left out of the home is said: %s', async (homeLeftOut, words) => {
    await answered({ homeLeftOut })
    expect(textOf('chat-left-out')).toBe(words)
  })
})
